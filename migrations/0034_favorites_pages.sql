-- Favoritos do comprador logado (lista de ids de produto em JSON, como a sacola).
-- Sem login, os favoritos ficam num cookie do aparelho.
ALTER TABLE customers ADD COLUMN favorites TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(favorites) AND length(favorites) <= 4000);

-- Páginas próprias da loja (Trocas, Guia de tamanhos…), com link no rodapé.
CREATE TABLE store_pages (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE CHECK(slug GLOB '[a-z0-9]*' AND slug NOT GLOB '*[^a-z0-9-]*' AND length(slug) BETWEEN 1 AND 60),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK(length(body) <= 20000),
  position INTEGER CHECK(position BETWEEN 1 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1))
) STRICT;
CREATE INDEX store_pages_order ON store_pages(position);
