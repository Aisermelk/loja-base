-- Compradores recuperam a senha só por link (e-mail pelo Resend ou gerado pela loja no painel).
-- O código de recuperação deixa de existir.
ALTER TABLE customers DROP COLUMN recovery_hash;
CREATE UNIQUE INDEX customers_reset ON customers(reset_hash) WHERE reset_hash IS NOT NULL;
