-- Extras › Blocos da página inicial (todos desligados até a lojista cadastrar ou ligar):
-- Vantagens (ícone, título e frase), Presentes por valor (faixas de preço com foto) e o bloco Sobre.
-- O cadastro de novidades usa a tabela leads e guarda sua configuração em integration_settings.
CREATE TABLE store_benefits (
  id TEXT PRIMARY KEY NOT NULL,
  icon TEXT NOT NULL CHECK (icon IN ('truck','card','swap','seal','gift','shield','star','whatsapp','pin','tag')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 40),
  text TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 80),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE price_ranges (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  min_cents INTEGER NOT NULL DEFAULT 0 CHECK (min_cents BETWEEN 0 AND 99999999),
  max_cents INTEGER CHECK (max_cents IS NULL OR max_cents BETWEEN 1 AND 99999999),
  image_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  CHECK (max_cents IS NULL OR max_cents > min_cents)
) STRICT;
CREATE INDEX price_ranges_image ON price_ranges(image_id);

CREATE TABLE store_about (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  kicker TEXT NOT NULL DEFAULT '' CHECK (length(kicker) <= 40),
  title TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 80),
  text TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 500),
  cta TEXT NOT NULL DEFAULT '' CHECK (length(cta) <= 30),
  link TEXT CHECK (link IS NULL OR length(link) BETWEEN 1 AND 300),
  image_id TEXT REFERENCES media(id) ON DELETE SET NULL
) STRICT;
