-- Desconto por quantidade nos cupons (Extras › Cupons):
-- min_items: mínimo de peças para valer; scope: só uma categoria (com subcategorias) ou uma tag;
-- tiers: preço fechado por quantidade, como [{"qty":3,"price":18000},{"qty":4,"price":22500}].
-- Com tiers, o cupom é "Preço por quantidade" (kind fica 'fixed' e amount guarda o preço da menor faixa).
ALTER TABLE coupons ADD COLUMN min_items INTEGER NOT NULL DEFAULT 0 CHECK (min_items BETWEEN 0 AND 999);
ALTER TABLE coupons ADD COLUMN scope TEXT CHECK (scope IS NULL OR scope GLOB 'category:?*' OR scope GLOB 'tag:?*');
ALTER TABLE coupons ADD COLUMN tiers TEXT CHECK (tiers IS NULL OR json_valid(tiers));
