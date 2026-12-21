-- Custo do produto: opcional, só aparece no painel. NULL = custo não informado.
ALTER TABLE products ADD COLUMN cost_cents INTEGER CHECK(cost_cents IS NULL OR cost_cents BETWEEN 0 AND 99999999);

-- O custo vai para o pedido no momento da compra: mudar o custo depois não altera pedidos antigos.
ALTER TABLE order_items ADD COLUMN cost_cents INTEGER;
CREATE TRIGGER order_item_cost AFTER INSERT ON order_items WHEN NEW.cost_cents IS NULL AND NEW.variant_id IS NOT NULL
BEGIN
  UPDATE order_items SET cost_cents=(
    SELECT p.cost_cents FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=NEW.variant_id
  ) WHERE id=NEW.id;
END;
