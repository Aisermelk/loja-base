-- Modelo Eletroeletrônicos e blocos novos (todos opcionais, valem para qualquer modelo):
-- marca do produto, fim do aviso (contagem regressiva), Perguntas frequentes, Como comprar e Depoimentos.
ALTER TABLE products ADD COLUMN brand TEXT CHECK (brand IS NULL OR length(brand) BETWEEN 1 AND 60);
ALTER TABLE store_notices ADD COLUMN ends_at TEXT CHECK (ends_at IS NULL OR length(ends_at) = 20);

CREATE TABLE store_faqs (
  id TEXT PRIMARY KEY NOT NULL,
  question TEXT NOT NULL CHECK (length(question) BETWEEN 1 AND 160),
  answer TEXT NOT NULL CHECK (length(answer) BETWEEN 1 AND 1000),
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE store_steps (
  id TEXT PRIMARY KEY NOT NULL,
  icon TEXT NOT NULL CHECK (length(icon) BETWEEN 1 AND 20),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  text TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 160),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE store_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 80),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  stars INTEGER NOT NULL DEFAULT 5 CHECK (stars BETWEEN 1 AND 5),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;
