-- Nome da escolha do produto (no lugar de "Tamanho"), por exemplo "Plano". Vazio = "Tamanho".
-- Com o nome preenchido e uma cor só, a página do produto esconde a escolha de cor e já marca a primeira opção.
ALTER TABLE products ADD COLUMN option_label TEXT CHECK (option_label IS NULL OR length(option_label) BETWEEN 1 AND 20);
