-- Detalhes da vitrine (tudo opcional e desligado por padrão):
-- foto da categoria (para as categorias em círculo), material do produto, tags como etiqueta no cartão
-- (com ordem própria) e texto opcional sobre o banner de cada destaque.
ALTER TABLE categories ADD COLUMN image_id TEXT REFERENCES media(id) ON DELETE SET NULL;
CREATE INDEX categories_image ON categories(image_id);

ALTER TABLE products ADD COLUMN material TEXT NOT NULL DEFAULT '' CHECK (length(material) <= 120);

ALTER TABLE tags ADD COLUMN badge INTEGER NOT NULL DEFAULT 0 CHECK (badge IN (0, 1));
ALTER TABLE tags ADD COLUMN position INTEGER CHECK (position BETWEEN 1 AND 9999);

ALTER TABLE storefront_highlights ADD COLUMN show_text INTEGER NOT NULL DEFAULT 0 CHECK (show_text IN (0, 1));
ALTER TABLE storefront_highlights ADD COLUMN kicker TEXT NOT NULL DEFAULT '' CHECK (length(kicker) <= 40);
ALTER TABLE storefront_highlights ADD COLUMN body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 160);
ALTER TABLE storefront_highlights ADD COLUMN cta TEXT NOT NULL DEFAULT '' CHECK (length(cta) <= 30);
ALTER TABLE storefront_highlights ADD COLUMN text_tone TEXT NOT NULL DEFAULT 'dark' CHECK (text_tone IN ('dark', 'light'));
