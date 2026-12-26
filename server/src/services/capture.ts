import type { QueryResultRow } from 'pg';
import type { CapturedRequest, SignatureStatus } from '../../../shared/types.js';
import { query } from '../db/pool.js';
import { sseManager } from './sseManager.js';

interface CapturedRequestRow extends QueryResultRow {
  id: string;
  endpointId: string;
  method: string;
  path: string;
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  bodyJson: unknown | null;
  rawBody: string;
  signatureStatus: SignatureStatus;
  receivedAt: Date;
}

export interface CaptureInput {
  endpointId: string;
  method: string;
  path: string;
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  bodyJson: unknown | null;
  rawBody: string;
  signatureStatus: SignatureStatus;
}

export async function saveCapturedRequest(
  input: CaptureInput,
): Promise<CapturedRequest> {
  const result = await query<CapturedRequestRow>(
    `INSERT INTO captured_requests
       (endpoint_id, method, path, headers, query, body_json, raw_body, signature_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING
       id,
       endpoint_id AS "endpointId",
       method,
       path,
       headers,
       query,
       body_json AS "bodyJson",
       raw_body AS "rawBody",
       signature_status AS "signatureStatus",
       received_at AS "receivedAt"`,
    [
      input.endpointId,
      input.method,
      input.path,
      input.headers,
      input.query,
      input.bodyJson,
      input.rawBody,
      input.signatureStatus,
    ],
  );

  const row = result.rows[0];
  const capturedRequest: CapturedRequest = {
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
  };
  sseManager.broadcast(input.endpointId, 'webhook', capturedRequest);
  return capturedRequest;
}
