-- Destaque com imagem pode ser banner (carrossel do topo) ou cartão de promoção (seção própria,
-- logo abaixo do banner). Os destaques que já existem continuam como banner.
ALTER TABLE storefront_highlights ADD COLUMN placement TEXT NOT NULL DEFAULT 'banner' CHECK (placement IN ('banner', 'card'));
