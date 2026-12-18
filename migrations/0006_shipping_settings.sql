CREATE TABLE shipping_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  postal_code TEXT NOT NULL CHECK(length(postal_code)=8 AND postal_code NOT GLOB '*[^0-9]*'),
  weight_grams INTEGER NOT NULL CHECK(weight_grams BETWEEN 1 AND 100000),
  length_cm REAL NOT NULL CHECK(length_cm BETWEEN 0.1 AND 999),
  width_cm REAL NOT NULL CHECK(width_cm BETWEEN 0.1 AND 999),
  height_cm REAL NOT NULL CHECK(height_cm BETWEEN 0.1 AND 999)
) STRICT;
