-- O banner da página inicial passa a ser feito em Extras › Destaques: cada destaque com imagem vira um slide,
-- com imagem para computador e, opcional, para celular. O banner atual vira o primeiro destaque e sai de Aparência.
ALTER TABLE storefront_highlights ADD COLUMN mobile_image_id TEXT REFERENCES media(id) ON DELETE SET NULL;
CREATE INDEX storefront_highlights_mobile ON storefront_highlights(mobile_image_id);

INSERT INTO storefront_highlights(id, title, image_id, mobile_image_id, product_id, position)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a'
    || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  'Banner principal',
  COALESCE(banner_id, mobile_banner_id),
  CASE WHEN banner_id IS NOT NULL AND mobile_banner_id IS NOT NULL AND mobile_banner_id <> banner_id THEN mobile_banner_id END,
  NULL,
  0
FROM store_settings WHERE id = 1 AND COALESCE(banner_id, mobile_banner_id) IS NOT NULL;
UPDATE store_settings SET banner_id = NULL, mobile_banner_id = NULL WHERE id = 1;

-- Extras › Avisos: frases curtas na faixa do topo da loja, uma por vez.
CREATE TABLE store_notices (
  id TEXT PRIMARY KEY NOT NULL,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 120),
  link TEXT CHECK (link IS NULL OR length(link) BETWEEN 1 AND 300),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX store_notices_order ON store_notices(active, position);
