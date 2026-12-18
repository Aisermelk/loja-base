CREATE TABLE order_whatsapp_contacts (
  order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id),
  phone TEXT NOT NULL
) STRICT;

CREATE TABLE order_notifications (
  order_id TEXT NOT NULL REFERENCES orders(id),
  recipient TEXT NOT NULL CHECK (recipient IN ('store','buyer')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  next_attempt INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending','sending','accepted','failed','uncertain','expired')),
  PRIMARY KEY (order_id, recipient)
) STRICT;

CREATE INDEX pending_order_notifications ON order_notifications(next_attempt, created_at) WHERE state='pending';
CREATE INDEX sending_order_notifications ON order_notifications(next_attempt) WHERE state='sending';

CREATE TRIGGER enqueue_paid_order_notifications AFTER UPDATE OF status ON orders
WHEN OLD.status='pending' AND NEW.status='paid' AND NEW.checkout IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO order_notifications(order_id,recipient) VALUES (NEW.id,'store');
  INSERT OR IGNORE INTO order_notifications(order_id,recipient)
  SELECT NEW.id,'buyer' FROM order_whatsapp_contacts WHERE order_id=NEW.id;
END;
