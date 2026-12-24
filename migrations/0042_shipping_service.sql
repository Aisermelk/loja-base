-- Serviço do Melhor Envio escolhido no checkout (id numérico: PAC, SEDEX, Jadlog, Loggi…).
-- Com ele o painel prepara a etiqueta também das transportadoras; pedidos antigos ficam NULL.
ALTER TABLE orders ADD COLUMN shipping_service INTEGER CHECK (shipping_service IS NULL OR shipping_service BETWEEN 1 AND 9999999);
