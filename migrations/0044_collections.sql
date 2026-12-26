-- Coleções na página inicial (Vitrine › Categorias e tags, em cada tag): foto, texto curto e onde aparece.
-- home_style: 0 = não aparece, 1 = cartão de coleção (Compre por estilo / Coleções), 2 = Compre o look (foto + produtos da tag).
ALTER TABLE tags ADD COLUMN image_id TEXT REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE tags ADD COLUMN home_style INTEGER NOT NULL DEFAULT 0 CHECK (home_style IN (0, 1, 2));
ALTER TABLE tags ADD COLUMN blurb TEXT NOT NULL DEFAULT '' CHECK (length(blurb) <= 120);
