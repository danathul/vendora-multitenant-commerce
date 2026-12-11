SELECT 'tenants' AS tbl, COUNT(*) AS exact_rows FROM tenants
UNION ALL SELECT 'stores',      COUNT(*) FROM stores
UNION ALL SELECT 'products',    COUNT(*) FROM products
UNION ALL SELECT 'customers',   COUNT(*) FROM customers
UNION ALL SELECT 'orders',      COUNT(*) FROM orders
UNION ALL SELECT 'order_items', COUNT(*) FROM order_items
UNION ALL SELECT 'payments',    COUNT(*) FROM payments
UNION ALL SELECT 'events',      COUNT(*) FROM events;

SELECT t.TABLE_NAME                                   AS tbl,
       t.TABLE_ROWS                                   AS est_rows,
       ROUND(t.DATA_LENGTH  / 1048576, 1)             AS data_mb,
       ROUND(t.INDEX_LENGTH / 1048576, 1)             AS index_mb,
       ROUND((t.DATA_LENGTH + t.INDEX_LENGTH) / 1048576, 1) AS total_mb,
       ROUND(t.DATA_LENGTH / NULLIF(t.TABLE_ROWS, 0)) AS bytes_per_row
FROM information_schema.TABLES t
WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME NOT LIKE 'app\_%'
ORDER BY t.DATA_LENGTH + t.INDEX_LENGTH DESC;

SELECT ROUND(SUM(DATA_LENGTH + INDEX_LENGTH) / 1073741824, 2) AS total_gb
FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE();

SELECT store_id, COUNT(*) AS orders_n,
       ROUND(100 * COUNT(*) / (SELECT COUNT(*) FROM orders), 2) AS pct
FROM orders GROUP BY store_id ORDER BY orders_n DESC LIMIT 5;
SELECT store_id, COUNT(*) AS orders_n
FROM orders GROUP BY store_id ORDER BY orders_n ASC LIMIT 5;

SELECT VERSION() AS mysql_version,
       @@innodb_buffer_pool_size DIV 1048576 AS buffer_pool_mb,
       @@innodb_flush_log_at_trx_commit AS flush_log_at_trx_commit;
