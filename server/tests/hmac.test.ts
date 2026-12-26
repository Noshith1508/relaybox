import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyHmacSignature } from '../src/services/hmac.js';

describe('verifyHmacSignature', () => {
  const rawBody = '{"event":"created"}';
  const secret = 'test-secret';
  const digest = createHmac('sha256', secret).update(rawBody).digest('hex');

  it('returns UNSIGNED when no secret is configured', () => {
    expect(verifyHmacSignature(rawBody, null, digest)).toBe('UNSIGNED');
    expect(verifyHmacSignature(rawBody, '', digest)).toBe('UNSIGNED');
  });

  it('returns MISSING when the signature header is absent', () => {
    expect(verifyHmacSignature(rawBody, secret, undefined)).toBe('MISSING');
  });

  it('accepts a correct digest with or without the sha256 prefix', () => {
    expect(verifyHmacSignature(rawBody, secret, digest)).toBe('VALID');
    expect(verifyHmacSignature(rawBody, secret, `sha256=${digest}`)).toBe('VALID');
  });

  it('returns TAMPERED for incorrect or malformed signatures', () => {
    expect(verifyHmacSignature(rawBody, secret, '0'.repeat(64))).toBe('TAMPERED');
    expect(verifyHmacSignature(rawBody, secret, 'not-a-signature')).toBe('TAMPERED');
  });
});
