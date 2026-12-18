-- T02: the indexes Vendora adds to the kit's tables. Each one is measured and justified in
-- docs/T01-T02-tuning-report.md. Run once per database, as an administrator:
--   mysql -uroot -p shopdb      < sql/t02_indexes.sql
--   mysql -uroot -p shopdb_full < sql/t02_indexes.sql      (takes several minutes)
-- Run it after sql/t06_partition_events.sql. The kit's load.sh drops its tables, so run both again
-- after every load.

-- events: the clickstream had no index at all
CREATE INDEX idx_events_session    ON events (session_id, event_type);
CREATE INDEX idx_events_store_time ON events (store_id, occurred_at, event_type);
CREATE INDEX idx_events_product    ON events (product_id, event_type, session_id);

-- orders
CREATE UNIQUE INDEX uq_orders_number      ON orders (order_number);
CREATE INDEX idx_orders_store_created     ON orders (store_id, created_at, id, total, status);
CREATE INDEX idx_orders_store_city        ON orders (store_id, shipping_city, created_at);
CREATE INDEX idx_orders_created           ON orders (created_at, status, total);

-- customers, payments, products
CREATE INDEX idx_customers_store_lastname ON customers (store_id, last_name);
CREATE INDEX idx_payments_status_created  ON payments (status, created_at, tenant_id, amount);
CREATE FULLTEXT INDEX ft_products_title   ON products (title);

-- fk_orders_store (store_id) is redundant now. MySQL created it only for the foreign key, so it
-- drops it by itself as soon as an index above starts with store_id: nothing to do here.

ANALYZE TABLE events, orders, customers, payments, products;
