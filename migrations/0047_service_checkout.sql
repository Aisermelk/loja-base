-- Produto sem entrega (serviço ou digital): quando a sacola só tem produtos assim, o checkout não pede endereço nem frete.
-- Mensalidade pelo Asaas: ao marcar o pedido como entregue, a loja cria a assinatura e guarda só o código dela.
ALTER TABLE products ADD COLUMN no_delivery INTEGER NOT NULL DEFAULT 0 CHECK (no_delivery IN (0, 1));
ALTER TABLE orders ADD COLUMN no_delivery INTEGER NOT NULL DEFAULT 0 CHECK (no_delivery IN (0, 1));
ALTER TABLE orders ADD COLUMN subscription_id TEXT CHECK (subscription_id IS NULL OR length(subscription_id) <= 100);
