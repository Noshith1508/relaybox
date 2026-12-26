export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface Endpoint {
  id: string;
  userId: string;
  name: string;
  slug: string;
  hasSecret: boolean;
  signatureHeader: string;
  isActive: boolean;
  createdAt: string;
}

export type SignatureStatus = 'VALID' | 'TAMPERED' | 'MISSING' | 'UNSIGNED';

export interface CapturedRequest {
  id: string;
  endpointId: string;
  method: string;
  path: string;
  headers: Record<string, unknown>;
  query: Record<string, unknown>;
  bodyJson: unknown | null;
  rawBody: string;
  signatureStatus: SignatureStatus;
  receivedAt: string;
}

export interface ReplayAttempt {
  id: string;
  capturedRequestId: string;
  targetUrl: string;
  latencyMs: number;
  statusCode: number | null;
  responseHeaders: Record<string, unknown> | null;
  responseBody: string | null;
  error: string | null;
  replayedAt: string;
}
