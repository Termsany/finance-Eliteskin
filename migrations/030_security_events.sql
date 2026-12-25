-- Sign-in and security events shown to the owner in «الإعدادات» (wrong passwords, blocks, sign-ins, password and key changes).
CREATE TABLE IF NOT EXISTS security_events (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  ip text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS security_events_at ON security_events(at DESC);
-- Sessions ended by signing out before their two weeks are over: a copied cookie stops working too. Hash only, never the token.
CREATE TABLE IF NOT EXISTS revoked_sessions (
  token_hash text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
