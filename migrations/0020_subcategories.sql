ALTER TABLE categories ADD COLUMN parent_id TEXT REFERENCES categories(id) ON DELETE RESTRICT;
CREATE INDEX categories_parent ON categories(parent_id);

CREATE TRIGGER category_parent_insert BEFORE INSERT ON categories
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM categories WHERE id=NEW.parent_id AND parent_id IS NULL AND id<>NEW.id
)
BEGIN
  SELECT RAISE(ABORT,'invalid_category_parent');
END;

CREATE TRIGGER category_parent_update BEFORE UPDATE OF parent_id ON categories
WHEN NEW.parent_id IS NOT NULL AND (
  NOT EXISTS (SELECT 1 FROM categories WHERE id=NEW.parent_id AND parent_id IS NULL AND id<>NEW.id)
  OR EXISTS (SELECT 1 FROM categories WHERE parent_id=NEW.id)
)
BEGIN
  SELECT RAISE(ABORT,'invalid_category_parent');
END;
