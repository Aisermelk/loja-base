-- Vantagens: enfeites delicados para o estilo em cartões (brilho, lua, diamante, coração, folha)
-- e frases maiores (até 160). A tabela é refeita porque o CHECK do ícone muda; os dados são copiados.
CREATE TABLE store_benefits_new (
  id TEXT PRIMARY KEY NOT NULL,
  icon TEXT NOT NULL CHECK (icon IN ('truck','card','swap','seal','gift','shield','star','whatsapp','pin','tag','sparkle','moon','diamond','heart','leaf')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  text TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 160),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 9999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;
INSERT INTO store_benefits_new(id,icon,title,text,position,active) SELECT id,icon,title,text,position,active FROM store_benefits;
DROP TABLE store_benefits;
ALTER TABLE store_benefits_new RENAME TO store_benefits;

-- Rodapé: cada página escolhe a coluna (1 ou 2); os nomes das colunas ficam em integration_settings('footer_columns').
ALTER TABLE store_pages ADD COLUMN footer_column INTEGER NOT NULL DEFAULT 1 CHECK (footer_column IN (1, 2));
