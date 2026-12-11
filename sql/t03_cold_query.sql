SET @small_store = 150;
SET @big_store   = 1;

SELECT VARIABLE_VALUE INTO @r0 FROM performance_schema.global_status
WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads';

EXPLAIN ANALYZE
SELECT id, order_number, status, total, created_at
FROM orders WHERE store_id = @small_store
ORDER BY created_at DESC LIMIT 20;

SELECT VARIABLE_VALUE INTO @r1 FROM performance_schema.global_status
WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads';
SELECT @small_store AS store_id, 'cold' AS state, @r1 - @r0 AS pages_read_from_disk;

EXPLAIN ANALYZE
SELECT id, order_number, status, total, created_at
FROM orders WHERE store_id = @small_store
ORDER BY created_at DESC LIMIT 20;

SELECT VARIABLE_VALUE INTO @r2 FROM performance_schema.global_status
WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads';

EXPLAIN ANALYZE
SELECT id, order_number, status, total, created_at
FROM orders WHERE store_id = @big_store
ORDER BY created_at DESC LIMIT 20;

SELECT VARIABLE_VALUE INTO @r3 FROM performance_schema.global_status
WHERE VARIABLE_NAME = 'Innodb_buffer_pool_reads';
SELECT @big_store AS store_id, 'cold' AS state, @r3 - @r2 AS pages_read_from_disk;

SELECT store_id, COUNT(*) AS rows_to_sort
FROM orders WHERE store_id IN (@small_store, @big_store) GROUP BY store_id;
