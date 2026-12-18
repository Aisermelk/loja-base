CREATE TABLE shipping_labels (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  provider_id TEXT UNIQUE,
  price_cents INTEGER CHECK(price_cents >= 0),
  state TEXT NOT NULL CHECK(state IN ('adding','staged','buying','paid','generated')),
  CHECK(state = 'adding' OR (provider_id IS NOT NULL AND price_cents IS NOT NULL))
);
