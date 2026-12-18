-- Observação opcional que a cliente escreve ao adicionar uma peça à sacola.
-- O texto segue para o pedido. A mesma variação pode aparecer em mais de uma linha,
-- com observações diferentes, por isso a reserva e a baixa de estoque somam as linhas.
ALTER TABLE order_items ADD COLUMN note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 120);

DROP TRIGGER checkout_start;
CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id,note)
  SELECT NEW.id,p.name,v.sku,v.color,v.size,json_extract(line.value,'$.quantity'),p.price_cents,v.id,
    coalesce(json_extract(line.value,'$.note'),'')
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND p.price_cents=json_extract(line.value,'$.price_cents');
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
