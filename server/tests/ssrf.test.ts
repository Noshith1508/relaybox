import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors/AppError.js';
import { validateReplayUrl } from '../src/services/ssrf.js';

const blockedUrlMessage =
  'Blocked by SSRF protection: private/internal target URL';

describe('validateReplayUrl', () => {
  it.each([
    'http://127.0.0.1:4000',
    'http://localhost/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1',
    'http://192.168.1.1',
    'http://[::1]',
    'http://[::ffff:127.0.0.1]',
    'file:///etc/passwd',
  ])('blocks %s', async (targetUrl) => {
    await expect(validateReplayUrl(targetUrl)).rejects.toMatchObject({
      message: blockedUrlMessage,
      status: 400,
    } satisfies Partial<AppError>);
  });
});
