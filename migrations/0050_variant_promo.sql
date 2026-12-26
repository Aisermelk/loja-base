-- Preço promocional na variação: price_cents é o preço cobrado e compare_at_cents o preço normal (riscado), como no produto.
-- "Variação por Tipo" (products.option_label = 'Tipo'); o nome livre antigo vira Tipo.
ALTER TABLE variants ADD COLUMN compare_at_cents INTEGER CHECK (compare_at_cents IS NULL OR compare_at_cents >= 1);
UPDATE products SET option_label='Tipo' WHERE option_label IS NOT NULL;
