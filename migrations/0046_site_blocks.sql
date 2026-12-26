-- Blocos opcionais para lojas que vendem serviço (como a própria EZER), desligados por padrão:
-- Portfólio (lojas ou trabalhos reais), Planos (comparação em cartões) e Contato (formulário curto que vira lead).
CREATE TABLE store_portfolio (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  url TEXT CHECK (url IS NULL OR (length(url) <= 300 AND url LIKE 'https://%')),
  image_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 60),
  quote TEXT NOT NULL DEFAULT '' CHECK (length(quote) <= 280),
  quote_by TEXT NOT NULL DEFAULT '' CHECK (length(quote_by) <= 60),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;
CREATE INDEX store_portfolio_image ON store_portfolio(image_id);

CREATE TABLE store_plans (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  price TEXT NOT NULL DEFAULT '' CHECK (length(price) <= 30),
  monthly TEXT NOT NULL DEFAULT '' CHECK (length(monthly) <= 30),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 120),
  features TEXT NOT NULL DEFAULT '' CHECK (length(features) <= 1000),
  highlight INTEGER NOT NULL DEFAULT 0 CHECK (highlight IN (0, 1)),
  cta TEXT NOT NULL DEFAULT '' CHECK (length(cta) <= 30),
  link TEXT CHECK (link IS NULL OR length(link) <= 300),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

-- Leads do formulário de contato chegam só com nome e WhatsApp: o e-mail passa a ser opcional
-- (continua único quando informado).
CREATE TABLE leads_next (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT COLLATE NOCASE UNIQUE,
  phone TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('novo','contato','qualificado','cliente')),
  notes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
INSERT INTO leads_next(id,name,email,phone,stage,notes,created_at)
  SELECT id,name,email,phone,stage,notes,CURRENT_TIMESTAMP FROM leads;
DROP TABLE leads;
ALTER TABLE leads_next RENAME TO leads;
