-- Run sections separately. Only CREATE TEMPORARY TABLE copies are modified.
USE shopdb;
SELECT * FROM sys.schema_unused_indexes WHERE object_schema='shopdb';
-- Potential left-prefix overlaps only. Preserve unique keys and verify FK dependencies.
WITH keys_by_name AS (
 SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE,
 GROUP_CONCAT(CONCAT(HEX(COLUMN_NAME),':',COALESCE(SUB_PART,0),':',COLLATION) ORDER BY SEQ_IN_INDEX) AS cols
 FROM information_schema.statistics
 WHERE TABLE_SCHEMA='shopdb' AND INDEX_TYPE='BTREE' AND IS_VISIBLE='YES'
 GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE HAVING COUNT(*)=COUNT(COLUMN_NAME)
)
SELECT a.TABLE_NAME,a.INDEX_NAME AS candidate,b.INDEX_NAME AS covering_key
FROM keys_by_name a JOIN keys_by_name b ON a.TABLE_NAME=b.TABLE_NAME
AND a.INDEX_NAME<>b.INDEX_NAME AND a.NON_UNIQUE=1
WHERE b.cols LIKE CONCAT(a.cols,',%') OR (a.cols=b.cols AND (b.NON_UNIQUE=0 OR a.INDEX_NAME>b.INDEX_NAME));

-- T02. Execute in one session. Compare the same 100k inputs with and without a secondary index.
CREATE TEMPORARY TABLE dana_base LIKE events;
CREATE TEMPORARY TABLE dana_indexed LIKE events;
ALTER TABLE dana_indexed ADD INDEX ix_store_time(store_id, occurred_at);
SET @t=NOW(6);
INSERT INTO dana_base SELECT * FROM events ORDER BY id LIMIT 100000;
SELECT TIMESTAMPDIFF(MICROSECOND,@t,NOW(6))/1000 AS base_ms;
SET @t=NOW(6);
INSERT INTO dana_indexed SELECT * FROM events ORDER BY id LIMIT 100000;
SELECT TIMESTAMPDIFF(MICROSECOND,@t,NOW(6))/1000 AS indexed_ms;
EXPLAIN ANALYZE SELECT * FROM dana_indexed WHERE store_id=1 ORDER BY occurred_at DESC LIMIT 20;
ALTER TABLE dana_indexed ALTER INDEX ix_store_time INVISIBLE;
EXPLAIN ANALYZE SELECT * FROM dana_indexed WHERE store_id=1 ORDER BY occurred_at DESC LIMIT 20;
ALTER TABLE dana_indexed ALTER INDEX ix_store_time VISIBLE;
