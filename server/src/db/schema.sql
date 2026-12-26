CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT;
UPDATE users SET name = split_part(email, '@', 1) WHERE name IS NULL;
ALTER TABLE users ALTER COLUMN name SET NOT NULL;

DO $$
BEGIN
  IF to_regclass('public.endpoints') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'endpoints'
        AND column_name = 'endpoint_key'
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'endpoints'
        AND column_name = 'slug'
    ) THEN
      ALTER TABLE endpoints RENAME COLUMN endpoint_key TO slug;
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'endpoints'
        AND column_name = 'signing_secret'
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'endpoints'
        AND column_name = 'hmac_secret'
    ) THEN
      ALTER TABLE endpoints RENAME COLUMN signing_secret TO hmac_secret;
    END IF;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  hmac_secret TEXT,
  signature_header TEXT NOT NULL DEFAULT 'x-signature',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE endpoints ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE endpoints ADD COLUMN IF NOT EXISTS hmac_secret TEXT;
ALTER TABLE endpoints
  ADD COLUMN IF NOT EXISTS signature_header TEXT NOT NULL DEFAULT 'x-signature';
ALTER TABLE endpoints
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
UPDATE endpoints
  SET slug = encode(gen_random_bytes(12), 'hex')
  WHERE slug IS NULL OR slug = '';
ALTER TABLE endpoints ALTER COLUMN slug SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS endpoints_slug_unique_idx ON endpoints (slug);

CREATE TABLE IF NOT EXISTS captured_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id UUID NOT NULL REFERENCES endpoints(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  headers JSONB NOT NULL DEFAULT '{}'::JSONB,
  query JSONB NOT NULL DEFAULT '{}'::JSONB,
  body_json JSONB,
  raw_body TEXT NOT NULL DEFAULT '',
  signature_status TEXT NOT NULL
    CHECK (signature_status IN ('VALID', 'TAMPERED', 'MISSING', 'UNSIGNED')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE captured_requests
  ADD COLUMN IF NOT EXISTS raw_body TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS captured_requests_headers_gin_idx
  ON captured_requests USING GIN (headers);
CREATE INDEX IF NOT EXISTS captured_requests_query_gin_idx
  ON captured_requests USING GIN (query);
CREATE INDEX IF NOT EXISTS captured_requests_body_json_gin_idx
  ON captured_requests USING GIN (body_json);
CREATE INDEX IF NOT EXISTS captured_requests_endpoint_received_id_idx
  ON captured_requests (endpoint_id, received_at DESC, id DESC);

DO $$
BEGIN
  IF to_regclass('public.replay_attempts') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'replay_attempts'
        AND column_name = 'attempted_at'
    )
    AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'replay_attempts'
        AND column_name = 'replayed_at'
    ) THEN
    ALTER TABLE replay_attempts RENAME COLUMN attempted_at TO replayed_at;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS replay_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  captured_request_id UUID NOT NULL
    REFERENCES captured_requests(id) ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER,
  response_headers JSONB,
  response_body TEXT,
  error TEXT,
  replayed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE replay_attempts
  ADD COLUMN IF NOT EXISTS latency_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replay_attempts
  ADD COLUMN IF NOT EXISTS replayed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS replay_attempts_request_replayed_idx
  ON replay_attempts (captured_request_id, replayed_at DESC);
