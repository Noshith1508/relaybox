import { createHmac, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { QueryResultRow } from 'pg';
import { z, ZodError } from 'zod';
import { query } from '../db/pool.js';
import { AppError } from '../errors/AppError.js';
import { requireAuth, requireStreamAuth } from '../middleware/auth.js';
import { saveCapturedRequest } from '../services/capture.js';
import { sseManager } from '../services/sseManager.js';

interface EndpointRow extends QueryResultRow {
  id: string;
  user_id: string;
  name: string;
  slug: string;
  hasSecret: boolean;
  signatureHeader: string;
  isActive: boolean;
  createdAt: Date;
}

interface RequestRow extends QueryResultRow {
  id: string;
  endpointId: string;
  method: string;
  path: string;
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  bodyJson: unknown | null;
  rawBody: string;
  signatureStatus: string;
  receivedAt: Date;
}

interface EndpointSecretRow extends QueryResultRow {
  id: string;
  slug: string;
  hmac_secret: string | null;
  signature_header: string;
}

const createEndpointSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().regex(/^[A-Za-z0-9_-]{3,100}$/).optional(),
  hmacSecret: z.string().max(1024).optional(),
  signatureHeader: z.string()
    .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/)
    .default('x-signature'),
});

const demoWebhookSchema = z.object({
  preset: z.enum(['razorpay', 'github', 'tampered']),
});

const requestQuerySchema = z.object({
  q: z.preprocess(
    (value) => value === '' ? undefined : value,
    z.string().trim().max(500).optional(),
  ),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
});

const cursorPayloadSchema = z.object({
  receivedAt: z.string().datetime(),
  id: z.string().uuid(),
});

export const endpointsRouter = Router();

function endpointSelect(): string {
  return `id, user_id, name, slug,
    (hmac_secret IS NOT NULL AND hmac_secret <> '') AS "hasSecret",
    signature_header AS "signatureHeader",
    is_active AS "isActive",
    created_at AS "createdAt"`;
}

function toEndpoint(row: EndpointRow) {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    slug: row.slug,
    hasSecret: row.hasSecret,
    signatureHeader: row.signatureHeader,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

function encodeCursor(request: RequestRow): string {
  return Buffer.from(JSON.stringify({
    receivedAt: request.receivedAt.toISOString(),
    id: request.id,
  })).toString('base64url');
}

function decodeCursor(value: string) {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    );
    return cursorPayloadSchema.parse(decoded);
  } catch (error) {
    if (error instanceof ZodError) {
      throw error;
    }
    throw new ZodError([{
      code: 'custom',
      message: 'Invalid cursor',
      path: ['cursor'],
    }]);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

endpointsRouter.post('/', requireAuth, async (req, res) => {
  const input = createEndpointSchema.parse(req.body);
  const slug = input.slug ?? randomBytes(18).toString('base64url');
  const secret = input.hmacSecret || null;

  try {
    const result = await query<EndpointRow>(
      `INSERT INTO endpoints
         (user_id, name, slug, hmac_secret, signature_header)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${endpointSelect()}`,
      [
        req.user!.id,
        input.name,
        slug,
        secret,
        input.signatureHeader.toLowerCase(),
      ],
    );
    res.status(201).json({ endpoint: toEndpoint(result.rows[0]) });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('An endpoint with this slug already exists.', 409);
    }
    throw error;
  }
});

endpointsRouter.get('/', requireAuth, async (req, res) => {
  const result = await query<EndpointRow>(
    `SELECT ${endpointSelect()}
     FROM endpoints
     WHERE user_id = $1
     ORDER BY created_at DESC, id DESC`,
    [req.user!.id],
  );
  res.json({ endpoints: result.rows.map(toEndpoint) });
});

endpointsRouter.delete('/:id', requireAuth, async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const result = await query(
    'DELETE FROM endpoints WHERE id = $1 AND user_id = $2 RETURNING id',
    [id, req.user!.id],
  );

  if (result.rowCount === 0) {
    throw new AppError('Endpoint not found.', 404);
  }

  res.json({ deleted: true });
});

endpointsRouter.get('/:id/requests', requireAuth, async (req, res) => {
  const endpointId = z.string().uuid().parse(req.params.id);
  const options = requestQuerySchema.parse(req.query);
  const endpoint = await query(
    'SELECT id FROM endpoints WHERE id = $1 AND user_id = $2',
    [endpointId, req.user!.id],
  );

  if (endpoint.rowCount === 0) {
    throw new AppError('Endpoint not found.', 404);
  }

  const values: unknown[] = [endpointId];
  const filters = ['endpoint_id = $1'];

  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    values.push(cursor.receivedAt, cursor.id);
    filters.push(
      `(received_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::uuid)`,
    );
  }

  if (options.q) {
    values.push(`%${options.q}%`);
    const searchParam = `$${values.length}`;
    filters.push(
      `(raw_body ILIKE ${searchParam}
        OR headers::text ILIKE ${searchParam}
        OR query::text ILIKE ${searchParam}
        OR body_json::text ILIKE ${searchParam})`,
    );
  }

  values.push(options.limit + 1);
  const limitParam = `$${values.length}`;
  const result = await query<RequestRow>(
    `SELECT
       id,
       endpoint_id AS "endpointId",
       method,
       path,
       headers,
       query,
       body_json AS "bodyJson",
       raw_body AS "rawBody",
       signature_status AS "signatureStatus",
       received_at AS "receivedAt"
     FROM captured_requests
     WHERE ${filters.join(' AND ')}
     ORDER BY received_at DESC, id DESC
     LIMIT ${limitParam}`,
    values,
  );

  const hasMore = result.rows.length > options.limit;
  const requests = result.rows.slice(0, options.limit).map((row) => ({
    id: row.id,
    endpointId: row.endpointId,
    method: row.method,
    path: row.path,
    headers: row.headers,
    query: row.query,
    bodyJson: row.bodyJson,
    rawBody: row.rawBody,
    signatureStatus: row.signatureStatus,
    receivedAt: row.receivedAt.toISOString(),
  }));
  const lastRequest = result.rows[options.limit - 1];

  res.json({
    requests,
    nextCursor: hasMore && lastRequest ? encodeCursor(lastRequest) : null,
  });
});

endpointsRouter.get('/:id/stream', requireStreamAuth, async (req, res) => {
  const endpointId = z.string().uuid().parse(req.params.id);
  const result = await query(
    'SELECT id FROM endpoints WHERE id = $1 AND user_id = $2',
    [endpointId, req.user!.id],
  );

  if (result.rowCount === 0) {
    throw new AppError('Endpoint not found.', 404);
  }

  res.status(200).set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  sseManager.addClient(endpointId, res);
});

endpointsRouter.post('/:id/test-webhook', requireAuth, async (req, res) => {
  const endpointId = z.string().uuid().parse(req.params.id);
  const { preset } = demoWebhookSchema.parse(req.body);
  const result = await query<EndpointSecretRow>(
    `SELECT id, slug, hmac_secret, signature_header
     FROM endpoints
     WHERE id = $1 AND user_id = $2`,
    [endpointId, req.user!.id],
  );
  const endpoint = result.rows[0];

  if (!endpoint) {
    throw new AppError('Endpoint not found.', 404);
  }

  const now = Math.floor(Date.now() / 1000);
  const payload = preset === 'github'
    ? {
        action: 'opened',
        number: 42,
        repository: { id: 123456, full_name: 'relaybox/demo' },
        sender: { login: 'relaybox-demo' },
        pull_request: {
          id: 987654,
          title: 'Demo webhook event',
          state: 'open',
        },
      }
    : {
        entity: 'event',
        account_id: 'acc_demo',
        contains: ['payment'],
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_demo_123',
              amount: 49900,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
        created_at: now,
      };
  const rawBody = JSON.stringify(payload);
  const correctSignature = endpoint.hmac_secret
    ? createHmac('sha256', endpoint.hmac_secret).update(rawBody).digest('hex')
    : undefined;
  const signature = preset === 'tampered' && correctSignature
    ? `${correctSignature.slice(0, -1)}${correctSignature.endsWith('0') ? '1' : '0'}`
    : correctSignature;
  const headers: Record<string, unknown> = {
    'content-type': 'application/json',
    'user-agent': 'RelayBox Demo Webhook/1.0',
  };
  if (signature !== undefined) {
    headers[endpoint.signature_header] = signature;
  }

  const capturedRequest = await saveCapturedRequest({
    endpointId: endpoint.id,
    method: 'POST',
    path: `/hook/${endpoint.slug}`,
    headers,
    query: {},
    bodyJson: payload,
    rawBody,
    signatureStatus: preset === 'tampered' && correctSignature
      ? 'TAMPERED'
      : endpoint.hmac_secret
        ? 'VALID'
        : 'UNSIGNED',
  });

  res.status(201).json(capturedRequest);
});
