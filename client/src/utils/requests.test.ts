import { describe, expect, it } from 'vitest';
import { buildCurlCommand, computeLineDiff } from './requests';

describe('buildCurlCommand', () => {
  it('includes the method, webhook URL, safe headers, and exact raw body', () => {
    const command = buildCurlCommand({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature': 'sha256=abc123',
        host: 'old.example.test',
        'content-length': '12',
        connection: 'keep-alive',
      },
      rawBody: `{"note":"it's ready"}`,
    }, 'https://relay.example.test/hook/demo');

    expect(command).toContain("curl -X 'POST'");
    expect(command).toContain("'https://relay.example.test/hook/demo'");
    expect(command).toContain("'content-type: application/json'");
    expect(command).toContain("'x-signature: sha256=abc123'");
    expect(command).toContain(`--data-raw '{"note":"it'\\''s ready"}'`);
    expect(command).not.toContain('old.example.test');
    expect(command).not.toContain('content-length');
  });
});

describe('computeLineDiff', () => {
  it('marks inserted and removed lines while preserving context', () => {
    expect(computeLineDiff('first\nold\nlast', 'first\nnew\nlast')).toEqual([
      { type: 'same', text: 'first' },
      { type: 'removed', text: 'old' },
      { type: 'added', text: 'new' },
      { type: 'same', text: 'last' },
    ]);
  });

  it('handles fully added, removed, and identical input', () => {
    expect(computeLineDiff('', 'one\ntwo')).toEqual([
      { type: 'added', text: 'one' },
      { type: 'added', text: 'two' },
    ]);
    expect(computeLineDiff('one\ntwo', '')).toEqual([
      { type: 'removed', text: 'one' },
      { type: 'removed', text: 'two' },
    ]);
    expect(computeLineDiff('same\nline', 'same\nline')).toEqual([
      { type: 'same', text: 'same' },
      { type: 'same', text: 'line' },
    ]);
  });
});
