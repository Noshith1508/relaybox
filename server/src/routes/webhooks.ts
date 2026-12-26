import type { Request, Response } from 'express';
import type { QueryResultRow } from 'pg';
import { query } from '../db/pool.js';
import { AppError } from '../errors/AppError.js';
import { saveCapturedRequest } from '../services/capture.js';
import { verifyHmacSignature } from '../services/hmac.js';

interface WebhookEndpointRow extends QueryResultRow {
  id: string;
  hmac_secret: string | null;
  signature_header: string;
}

export async function ingestWebhook(req: Request, res: Response): Promise<void> {
  const rawBodyBuffer = Buffer.isBuffer(req.body)
    ? req.body
    : req.body === undefined
      ? Buffer.alloc(0)
      : null;

  if (!rawBodyBuffer) {
    throw new Error('Webhook body was not captured as a raw buffer.');
  }

  const endpointResult = await query<WebhookEndpointRow>(
    `SELECT id, hmac_secret, signature_header
     FROM endpoints
     WHERE slug = $1 AND is_active = TRUE`,
    [req.params.slug],
  );
  const endpoint = endpointResult.rows[0];

  if (!endpoint) {
    throw new AppError('Webhook endpoint not found.', 404);
  }

  const rawBody = rawBodyBuffer.toString('utf8');
  const signatureStatus = verifyHmacSignature(
    rawBody,
    endpoint.hmac_secret,
    req.get(endpoint.signature_header),
  );
  let bodyJson: unknown = null;
  const contentType = req.get('content-type') ?? '';

  if (/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(contentType)) {
    try {
      bodyJson = JSON.parse(rawBody) as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) {
        const malformedJson = new SyntaxError('Malformed JSON') as SyntaxError & {
          status: number;
        };
        malformedJson.status = 400;
        throw malformedJson;
      }
      throw error;
    }
  }

  const capturedRequest = await saveCapturedRequest({
    endpointId: endpoint.id,
    method: req.method,
    path: req.path,
    headers: req.headers,
    query: req.query,
    bodyJson,
    rawBody,
    signatureStatus,
  });

  res.status(200).json({
    received: true,
    requestId: capturedRequest.id,
    signatureStatus,
  });
}
