-- Acessos da cliente ao painel. Só a chave geral (ADMIN_VERIFIER) cria, renova e revoga.
-- A cliente cria a própria senha por um convite de 24 horas e uso único; ninguém vê a senha.
-- credential liga as sessões ao acesso e muda a cada troca de senha, renovação ou revogação.
CREATE TABLE admin_access (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 60),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(email) BETWEEN 3 AND 254),
  password_hash TEXT,
  credential TEXT NOT NULL UNIQUE CHECK (length(credential) = 64),
  invite_hash TEXT UNIQUE,
  invite_expires INTEGER,
  reset_hash TEXT UNIQUE,
  reset_expires INTEGER,
  expires INTEGER,
  created_at INTEGER NOT NULL,
  password_at INTEGER,
  last_used INTEGER
) STRICT;
