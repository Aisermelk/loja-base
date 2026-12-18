ALTER TABLE orders ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'mercado_pago'
  CHECK(payment_provider IN ('mercado_pago','infinitepay'));

-- Only orders that have never attempted to create a payment link can switch.
UPDATE orders SET payment_provider='infinitepay'
WHERE checkout IS NOT NULL AND status='pending' AND payment_claim IS NULL AND payment_url IS NULL;
