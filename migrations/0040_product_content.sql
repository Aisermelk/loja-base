-- Conteúdo do produto no estilo Shopee. Tudo opcional; a descrição que já existe vira a descrição longa.
-- summary: descrição curta (abaixo do preço). specs: ficha técnica [["Banho","Ouro 18k"], ...].
-- sizes/sizes_image_id: medidas e tamanhos. care: cuidados. returns: trocas e garantia (vazio usa o texto da loja).
-- weight_g e *_cm: pacote do produto para o Melhor Envio (vazio usa a embalagem padrão da loja).
ALTER TABLE products ADD COLUMN summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 200);
ALTER TABLE products ADD COLUMN specs TEXT CHECK (specs IS NULL OR json_valid(specs));
ALTER TABLE products ADD COLUMN sizes TEXT NOT NULL DEFAULT '' CHECK (length(sizes) <= 2000);
ALTER TABLE products ADD COLUMN sizes_image_id TEXT REFERENCES media(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN care TEXT NOT NULL DEFAULT '' CHECK (length(care) <= 1000);
ALTER TABLE products ADD COLUMN returns TEXT NOT NULL DEFAULT '' CHECK (length(returns) <= 1000);
ALTER TABLE products ADD COLUMN weight_g INTEGER CHECK (weight_g IS NULL OR weight_g BETWEEN 1 AND 100000);
ALTER TABLE products ADD COLUMN length_cm INTEGER CHECK (length_cm IS NULL OR length_cm BETWEEN 1 AND 200);
ALTER TABLE products ADD COLUMN width_cm INTEGER CHECK (width_cm IS NULL OR width_cm BETWEEN 1 AND 200);
ALTER TABLE products ADD COLUMN height_cm INTEGER CHECK (height_cm IS NULL OR height_cm BETWEEN 1 AND 200);
