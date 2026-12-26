-- Preço por variação (opcional; vazio = preço do produto) e mensalidade (opcional, informativa:
-- não é cobrada no checkout). Serve para quem vende serviço com planos, como a própria EZER.
ALTER TABLE products ADD COLUMN monthly_cents INTEGER CHECK (monthly_cents IS NULL OR monthly_cents BETWEEN 1 AND 99999999);
ALTER TABLE variants ADD COLUMN price_cents INTEGER CHECK (price_cents IS NULL OR price_cents BETWEEN 1 AND 99999999);
ALTER TABLE variants ADD COLUMN monthly_cents INTEGER CHECK (monthly_cents IS NULL OR monthly_cents BETWEEN 1 AND 99999999);
ALTER TABLE order_items ADD COLUMN monthly_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_cents >= 0);

DROP TRIGGER checkout_start;
CREATE TRIGGER checkout_start AFTER INSERT ON orders WHEN NEW.checkout IS NOT NULL
BEGIN
  INSERT INTO order_items(order_id,name,sku,color,size,quantity,price_cents,variant_id,note,monthly_cents)
  SELECT NEW.id,p.name,v.sku,v.color,v.size,json_extract(line.value,'$.quantity'),coalesce(v.price_cents,p.price_cents),v.id,
    coalesce(json_extract(line.value,'$.note'),''),coalesce(v.monthly_cents,p.monthly_cents,0)
  FROM json_each(NEW.checkout) line
  JOIN variants v ON v.id=json_extract(line.value,'$.id')
  JOIN products p ON p.id=v.product_id
  WHERE p.status='published' AND coalesce(v.price_cents,p.price_cents)=json_extract(line.value,'$.price_cents');
  SELECT CASE WHEN changes() <> json_array_length(NEW.checkout) THEN RAISE(ABORT,'checkout_changed') END;
  SELECT CASE WHEN NEW.channel='vitrine' AND EXISTS (
    SELECT 1 FROM order_items i JOIN variants v ON v.id=i.variant_id WHERE i.order_id=NEW.id
    GROUP BY v.id HAVING SUM(i.quantity) > MAX(v.stock - v.reserved)
  ) THEN RAISE(ABORT,'checkout_changed') END;
  UPDATE variants SET reserved=reserved+(
    SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=NEW.id AND i.variant_id=variants.id
  ) WHERE NEW.channel='checkout' AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id);
  INSERT INTO order_history(order_id,status) VALUES(NEW.id,NEW.status);
END;
