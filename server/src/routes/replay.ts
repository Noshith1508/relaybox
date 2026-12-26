import { Router } from 'express';
import type { QueryResultRow } from 'pg';
import { z } from 'zod';
import type { ReplayAttempt } from '../../../shared/types.js';
import { query } from '../db/pool.js';
import { AppError } from '../errors/AppError.js';
import { requireAuth } from '../middleware/auth.js';
import { validateReplayUrl } from '../services/ssrf.js';

interface ReplayableRequestRow extends QueryResultRow {
  id: string;
  method: string;
  raw_body: string;
  headers: Record<string, unknown>;
}

interface ReplayAttemptRow extends QueryResultRow {
  id: string;
  capturedRequestId: string;
  targetUrl: string;
  latencyMs: number;
  statusCode: number | null;
  responseHeaders: Record<string, unknown> | null;
  responseBody: string | null;
  error: string | null;
  replayedAt: Date;
}

const createReplaySchema = z.object({
  targetUrl: z.string().url(),
});

export const replayRouter = Router();
replayRouter.use(requireAuth);

const blockedHeaders = new Set([
  'connection',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function safeHeaders(headers: Record<string, unknown>): Headers {
  const connectionValue = headers.connection;
  const connectionHeaders = new Set(
    (typeof connectionValue === 'string' ? connectionValue : '')
      .split(',')
      .map((header) => header.trim().toLowerCase())
      .filter(Boolean),
  );
  const result = new Headers();

  for (const [name, rawValue] of Object.entries(headers)) {
    const normalizedName = name.toLowerCase();
    if (
      blockedHeaders.has(normalizedName) ||
      connectionHeaders.has(normalizedName)
    ) {
      continue;
    }

    const value = typeof rawValue === 'string'
      ? rawValue
      : Array.isArray(rawValue) &&
          rawValue.every((part): part is string => typeof part === 'string')
        ? rawValue.join(', ')
        : undefined;
    if (value === undefined || /[\r\n]/.test(value)) {
      continue;
    }

    try {
      result.append(normalizedName, value);
    } catch {
      continue;
    }
  }

  return result;
}

function toReplayAttempt(row: ReplayAttemptRow): ReplayAttempt {
  return {
    id: row.id,
    capturedRequestId: row.capturedRequestId,
    targetUrl: row.targetUrl,
    latencyMs: row.latencyMs,
    statusCode: row.statusCode,
    responseHeaders: row.responseHeaders,
    responseBody: row.responseBody,
    error: row.error,
    replayedAt: row.replayedAt.toISOString(),
  };
}

replayRouter.post('/:id/replay', async (req, res) => {
  const requestId = z.string().uuid().parse(req.params.id);
  const { targetUrl } = createReplaySchema.parse(req.body);
  const requestResult = await query<ReplayableRequestRow>(
    `SELECT cr.id, cr.method, cr.raw_body, cr.headers
     FROM captured_requests cr
     JOIN endpoints e ON e.id = cr.endpoint_id
     WHERE cr.id = $1 AND e.user_id = $2`,
    [requestId, req.user!.id],
  );
  const capturedRequest = requestResult.rows[0];

  if (!capturedRequest) {
    throw new AppError('Captured request not found.', 404);
  }

  await validateReplayUrl(targetUrl);

  const startedAt = performance.now();
  let statusCode: number | null = null;
  let responseHeaders: Record<string, unknown> | null = null;
  let responseBody: string | null = null;
  let replayError: string | null = null;

  try {
    const response = await fetch(targetUrl, {
      method: capturedRequest.method,
      headers: safeHeaders(capturedRequest.headers),
      body: ['GET', 'HEAD'].includes(capturedRequest.method.toUpperCase())
        ? undefined
        : capturedRequest.raw_body,
      signal: AbortSignal.timeout(10_000),
      redirect: 'manual',
    });
    statusCode = response.status;
    responseHeaders = Object.fromEntries(response.headers.entries());
    responseBody = await response.text();
  } catch (error) {
    replayError = error instanceof Error ? error.message : 'Replay request failed.';
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  const saved = await query<ReplayAttemptRow>(
    `INSERT INTO replay_attempts
       (captured_request_id, target_url, latency_ms, status_code,
        response_headers, response_body, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING
       id,
       captured_request_id AS "capturedRequestId",
       target_url AS "targetUrl",
       latency_ms AS "latencyMs",
       status_code AS "statusCode",
       response_headers AS "responseHeaders",
       response_body AS "responseBody",
       error,
       replayed_at AS "replayedAt"`,
    [
      requestId,
      targetUrl,
      latencyMs,
      statusCode,
      responseHeaders,
      responseBody,
      replayError,
    ],
  );

  res.status(201).json(toReplayAttempt(saved.rows[0]));
});

replayRouter.get('/:id/replays', async (req, res) => {
  const requestId = z.string().uuid().parse(req.params.id);
  const ownedRequest = await query(
    `SELECT cr.id
     FROM captured_requests cr
     JOIN endpoints e ON e.id = cr.endpoint_id
     WHERE cr.id = $1 AND e.user_id = $2`,
    [requestId, req.user!.id],
  );

  if (ownedRequest.rowCount === 0) {
    throw new AppError('Captured request not found.', 404);
  }

  const result = await query<ReplayAttemptRow>(
    `SELECT
       id,
       captured_request_id AS "capturedRequestId",
       target_url AS "targetUrl",
       latency_ms AS "latencyMs",
       status_code AS "statusCode",
       response_headers AS "responseHeaders",
       response_body AS "responseBody",
       error,
       replayed_at AS "replayedAt"
     FROM replay_attempts
     WHERE captured_request_id = $1
     ORDER BY replayed_at DESC, id DESC`,
    [requestId],
  );

  res.json({ replays: result.rows.map(toReplayAttempt) });
});
