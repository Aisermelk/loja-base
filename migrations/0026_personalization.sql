-- Personalização opcional por produto (ex.: "Nome para gravar").
-- Rótulo vazio desliga o campo. O texto escolhido vai para a sacola e para o pedido.
ALTER TABLE products ADD COLUMN personalization_label TEXT NOT NULL DEFAULT ''
  CHECK (length(personalization_label) <= 60);
ALTER TABLE products ADD COLUMN personalization_max INTEGER NOT NULL DEFAULT 30
  CHECK (personalization_max BETWEEN 1 AND 120);
ALTER TABLE products ADD COLUMN personalization_required INTEGER NOT NULL DEFAULT 0
  CHECK (personalization_required IN (0, 1));
ALTER TABLE order_items ADD COLUMN personalization TEXT NOT NULL DEFAULT ''
  CHECK (length(personalization) <= 120);

-- A mesma variação pode aparecer em mais de uma linha, com textos diferentes.
-- Por isso a reserva e a baixa de estoque passam a somar as linhas da variação.
DROP TRIGGER checkout_start;
CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id,personalization)
  SELECT NEW.id,p.name,v.sku,v.color,v.size,json_extract(line.value,'$.quantity'),p.price_cents,v.id,
    coalesce(json_extract(line.value,'$.personalization'),'')
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND p.price_cents=json_extract(line.value,'$.price_cents')
    AND (
      (coalesce(json_extract(line.value,'$.personalization'),'')='' AND p.personalization_required=0)
      OR (p.personalization_label<>'' AND length(json_extract(line.value,'$.personalization')) BETWEEN 1 AND p.personalization_max)
    );
  SELECT CASE WHEN changes() <> json_array_length(NEW.checkout) THEN RAISE(ABORT,'checkout_changed') END;
  UPDATE variants SET reserved=reserved+(
    SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;

DROP TRIGGER checkout_transition;
CREATE TRIGGER checkout_transition AFTER UPDATE OF status ON orders
WHEN NEW.checkout IS NOT NULL AND NEW.status<>OLD.status
BEGIN
  SELECT CASE WHEN NOT (
    (OLD.status='pending' AND NEW.status IN ('paid','cancelled')) OR
    (OLD.status='paid' AND NEW.status IN ('preparing','refunded')) OR
    (OLD.status='preparing' AND NEW.status IN ('shipped','refunded')) OR
    (OLD.status='shipped' AND NEW.status IN ('delivered','refunded')) OR
    (OLD.status='delivered' AND NEW.status='refunded')
  ) THEN RAISE(ABORT,'order_transition') END;
  UPDATE variants SET reserved=reserved-(
    SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE OLD.status='pending' AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO stock_movements(request_id,variant_id,delta,reason)
  SELECT NEW.id || ':' || id,variant_id,-quantity,'Pedido ' || NEW.number
  FROM order_items WHERE order_id=NEW.id AND OLD.status='pending' AND NEW.status='paid';
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;
