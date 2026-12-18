-- Accesses the support key hands to store owners. Only a digest of the
-- e-mail and key is stored; the key itself is shown once and never saved.
CREATE TABLE admin_access (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 60),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  credential TEXT NOT NULL UNIQUE CHECK (length(credential) = 64),
  expires INTEGER,
  created_at INTEGER NOT NULL,
  last_used INTEGER
) STRICT;
