CREATE TABLE hiring_inbox_grant (
  owner_id uuid PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  access_version integer NOT NULL,
  client_id text NOT NULL,
  code_hash text,
  challenge text,
  code_until timestamptz,
  access_hash text,
  access_until timestamptz,
  refresh_hash text,
  refresh_until timestamptz
);
