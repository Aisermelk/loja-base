-- Página inicial como site: cada produto pode ter um link de demonstração (botão "Ver demonstração").
ALTER TABLE products ADD COLUMN demo_url TEXT CHECK (demo_url IS NULL OR (length(demo_url) <= 300 AND demo_url LIKE 'https://%'));
