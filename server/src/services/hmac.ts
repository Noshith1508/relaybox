import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SignatureStatus } from '../../../shared/types.js';

export function verifyHmacSignature(
  rawBody: string,
  secret: string | null,
  receivedHeader: string | undefined,
): SignatureStatus {
  if (!secret) {
    return 'UNSIGNED';
  }

  if (receivedHeader === undefined) {
    return 'MISSING';
  }

  const signature = receivedHeader.trim().replace(/^sha256=/i, '');
  if (!/^[a-f\d]{64}$/i.test(signature)) {
    return 'TAMPERED';
  }

  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest();
  const received = Buffer.from(signature, 'hex');

  if (expected.length !== received.length) {
    return 'TAMPERED';
  }

  return timingSafeEqual(expected, received) ? 'VALID' : 'TAMPERED';
}
