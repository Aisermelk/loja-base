-- Números de pedido curtos e em sequência (1001, 1002, ...). Os pedidos antigos mantêm o número que já
-- foi enviado ao comprador. O contador só avança quando um pedido é gravado de fato (gatilho), então
-- uma tentativa recusada não pula número; o índice único de orders.number impede repetição.
CREATE TABLE order_counter (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last INTEGER NOT NULL
);
INSERT INTO order_counter(id, last)
SELECT 1, MAX(1000, COALESCE((SELECT MAX(CAST(number AS INTEGER)) FROM orders WHERE number NOT GLOB '*[^0-9]*' AND number <> ''), 0));

CREATE TRIGGER order_counter_advance AFTER INSERT ON orders
WHEN NEW.number NOT GLOB '*[^0-9]*' AND NEW.number <> ''
BEGIN
  UPDATE order_counter SET last = CAST(NEW.number AS INTEGER) WHERE id = 1 AND last < CAST(NEW.number AS INTEGER);
END;
