import { createHmac, randomUUID } from 'node:crypto';
import type { QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool, query } from '../src/db/pool.js';

const suffix = randomUUID();
const password = randomUUID();
const userA = {
  email: `relaybox-test-a-${suffix}@example.com`,
  name: 'RelayBox Test A',
};
const userB = {
  email: `relaybox-test-b-${suffix}@example.com`,
  name: 'RelayBox Test B',
};
const testEmails = [userA.email, userB.email];
const endpointSecret = `test-hmac-${suffix}`;

let tokenA = '';
let tokenB = '';
let endpointId = '';
let endpointSlug = '';
let capturedRequestId = '';

afterAll(async () => {
  try {
    if (endpointId) {
      await query('DELETE FROM endpoints WHERE id = $1', [endpointId]);
    }
    await query('DELETE FROM users WHERE email = ANY($1::text[])', [testEmails]);
  } finally {
    await pool.end();
  }
});

describe.sequential('RelayBox API integration', () => {
  it('checks PostgreSQL health and exercises registration, login, and auth guards', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', db: 'connected' });

    const registerA = await request(app)
      .post('/api/auth/register')
      .send({ ...userA, password });
    expect(registerA.status).toBe(201);
    expect(registerA.body.user).toMatchObject({
      email: userA.email,
      name: userA.name,
    });
    tokenA = registerA.body.token;

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: userA.email, password });
    expect(loginA.status).toBe(200);
    tokenA = loginA.body.token;

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({
      email: userA.email,
      name: userA.name,
    });

    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect(
      (await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid.token.value')).status,
    ).toBe(401);

    const registerB = await request(app)
      .post('/api/auth/register')
      .send({ ...userB, password });
    expect(registerB.status).toBe(201);
    tokenB = registerB.body.token;
  });

  it('creates and lists an endpoint without exposing its HMAC secret', async () => {
    const created = await request(app)
      .post('/api/endpoints')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Integration endpoint', hmacSecret: endpointSecret });

    expect(created.status).toBe(201);
    endpointId = created.body.endpoint.id;
    endpointSlug = created.body.endpoint.slug;
    expect(endpointSlug).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(created.body.endpoint.hasSecret).toBe(true);

    const listed = await request(app)
      .get('/api/endpoints')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listed.status).toBe(200);
    expect(listed.body.endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: endpointId, hasSecret: true }),
      ]),
    );
    expect(JSON.stringify(listed.body)).not.toContain(endpointSecret);
  });

  it('captures signed, tampered, missing-signature, and non-JSON webhooks', async () => {
    const rawBody = '{"event":"payment.captured","amount":49900}';
    const validSignature = createHmac('sha256', endpointSecret)
      .update(rawBody)
      .digest('hex');

    const valid = await request(app)
      .post(`/hook/${endpointSlug}`)
      .set('Content-Type', 'application/json')
      .set('x-signature', `sha256=${validSignature}`)
      .send(rawBody);
    expect(valid.status).toBe(200);
    capturedRequestId = valid.body.requestId;
    const saved = await query<QueryResultRow & {
      raw_body: string;
      headers: Record<string, unknown>;
    }>(
      'SELECT raw_body, headers FROM captured_requests WHERE id = $1',
      [capturedRequestId],
    );
    expect(saved.rows[0].raw_body).toBe(rawBody);
    expect(saved.rows[0].headers['x-signature']).toBe(`sha256=${validSignature}`);
    expect(valid.body.signatureStatus).toBe('VALID');

    const searched = await request(app)
      .get(`/api/endpoints/${endpointId}/requests?q=payment.captured`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(searched.status).toBe(200);
    expect(searched.body.requests).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: capturedRequestId })]),
    );

    const tampered = await request(app)
      .post(`/hook/${endpointSlug}`)
      .set('Content-Type', 'application/json')
      .set('x-signature', '0'.repeat(64))
      .send(rawBody);
    expect(tampered.status).toBe(200);
    expect(tampered.body.signatureStatus).toBe('TAMPERED');

    const missing = await request(app)
      .post(`/hook/${endpointSlug}`)
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(missing.status).toBe(200);
    expect(missing.body.signatureStatus).toBe('MISSING');

    const plainText = await request(app)
      .post(`/hook/${endpointSlug}`)
      .set('Content-Type', 'text/plain')
      .send('not JSON; preserve this raw text');
    expect(plainText.status).toBe(200);
    expect(plainText.body.signatureStatus).toBe('MISSING');
    const plainTextCapture = await query<QueryResultRow & {
      raw_body: string;
      body_json: unknown | null;
    }>(
      'SELECT raw_body, body_json FROM captured_requests WHERE id = $1',
      [plainText.body.requestId],
    );
    expect(plainTextCapture.rows[0].raw_body).toBe('not JSON; preserve this raw text');
    expect(plainTextCapture.rows[0].body_json).toBeNull();

    const oversized = await request(app)
      .post(`/hook/${endpointSlug}`)
      .set('Content-Type', 'text/plain')
      .send('x'.repeat(100 * 1024 + 1));
    expect(oversized.status).toBe(413);
  });

  it('isolates endpoint requests and replay attempts between users', async () => {
    const ownEndpoints = await request(app)
      .get('/api/endpoints')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(ownEndpoints.status).toBe(200);
    expect(ownEndpoints.body.endpoints).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: endpointId })]),
    );

    const requests = await request(app)
      .get(`/api/endpoints/${endpointId}/requests`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect([403, 404]).toContain(requests.status);

    const replay = await request(app)
      .post(`/api/requests/${capturedRequestId}/replay`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ targetUrl: 'http://127.0.0.1:4000' });
    expect([403, 404]).toContain(replay.status);

    const deletion = await request(app)
      .delete(`/api/endpoints/${endpointId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect([403, 404]).toContain(deletion.status);
  });

  it('blocks private targets before replay and keeps a replay history endpoint', async () => {
    const blocked = await request(app)
      .post(`/api/requests/${capturedRequestId}/replay`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ targetUrl: 'http://127.0.0.1:4000' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error).toBe(
      'Blocked by SSRF protection: private/internal target URL',
    );

    const history = await request(app)
      .get(`/api/requests/${capturedRequestId}/replays`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(history.status).toBe(200);
    expect(history.body.replays).toEqual([]);
  });

  it('creates a valid demo webhook capture and deletes the endpoint', async () => {
    const demo = await request(app)
      .post(`/api/endpoints/${endpointId}/test-webhook`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ preset: 'razorpay' });
    expect(demo.status).toBe(201);
    expect(demo.body.signatureStatus).toBe('VALID');
    expect(demo.body.bodyJson.event).toBe('payment.captured');

    const tamperedDemo = await request(app)
      .post(`/api/endpoints/${endpointId}/test-webhook`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ preset: 'tampered' });
    expect(tamperedDemo.status).toBe(201);
    expect(tamperedDemo.body.signatureStatus).toBe('TAMPERED');

    const deleted = await request(app)
      .delete(`/api/endpoints/${endpointId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true });
  });
});
