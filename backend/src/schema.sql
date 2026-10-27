CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  phone text,
  password_hash text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS challenges (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('verify','reset','delete')),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS groups (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id),
  budget bigint CHECK (budget > 0 AND budget <= 1000000000000),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS members (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id),
  user_id uuid REFERENCES users(id),
  display_name text NOT NULL,
  email text,
  phone text,
  family_size integer NOT NULL CHECK (family_size BETWEEN 0 AND 1000),
  status text NOT NULL CHECK (status IN ('active','pending','removed')),
  UNIQUE(group_id,user_id)
);
CREATE INDEX IF NOT EXISTS members_group_idx ON members(group_id);
CREATE TABLE IF NOT EXISTS invites (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id),
  member_id uuid REFERENCES members(id),
  email text,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS join_requests (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id),
  user_id uuid NOT NULL REFERENCES users(id),
  member_id uuid REFERENCES members(id),
  UNIQUE(group_id,user_id)
);
CREATE TABLE IF NOT EXISTS entries (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id),
  created_by uuid NOT NULL REFERENCES users(id),
  request_hash text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS entries_group_idx ON entries(group_id,created_at);
CREATE TABLE IF NOT EXISTS audit (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL,
  detail jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_group_idx ON audit(group_id,created_at);
INSERT INTO schema_migrations(version) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS creator_deleted boolean NOT NULL DEFAULT false;
ALTER TABLE challenges DROP CONSTRAINT IF EXISTS challenges_kind_check;
ALTER TABLE challenges ADD CONSTRAINT challenges_kind_check CHECK (kind IN ('verify','reset','delete'));
CREATE TABLE IF NOT EXISTS support_orders (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES users(id),
  amount bigint NOT NULL CHECK (amount BETWEEN 100 AND 10000000),
  provider_order_id text UNIQUE,
  payment_id text UNIQUE,
  status text NOT NULL CHECK (status IN ('creating','created','authorized','paid','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES (2) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_expiry_idx ON rate_limits(expires_at);
INSERT INTO schema_migrations(version) VALUES (3) ON CONFLICT DO NOTHING;
