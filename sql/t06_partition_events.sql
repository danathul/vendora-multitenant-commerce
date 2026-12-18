-- T06: events, partitioned by month. Run BEFORE sql/t02_indexes.sql (the indexes become a third smaller), once per
-- database, when the API is stopped (MySQL rebuilds the table; writes wait until it is done):
--   mysql -uroot -p shopdb      < sql/t06_partition_events.sql
--   mysql -uroot -p shopdb_full < sql/t06_partition_events.sql
-- Why events, why by month, and the measurements: docs/T06-partitioning.md

-- MySQL's rule: the partition column must be part of every unique key, so the key becomes
-- (id, occurred_at). id is still AUTO_INCREMENT.
ALTER TABLE events DROP PRIMARY KEY, ADD PRIMARY KEY (id, occurred_at)
PARTITION BY RANGE COLUMNS (occurred_at) (
  PARTITION p2024_09 VALUES LESS THAN ('2024-10-01'),
  PARTITION p2024_10 VALUES LESS THAN ('2024-11-01'),
  PARTITION p2024_11 VALUES LESS THAN ('2024-12-01'),
  PARTITION p2024_12 VALUES LESS THAN ('2025-01-01'),
  PARTITION p2025_01 VALUES LESS THAN ('2025-02-01'),
  PARTITION p2025_02 VALUES LESS THAN ('2025-03-01'),
  PARTITION p2025_03 VALUES LESS THAN ('2025-04-01'),
  PARTITION p2025_04 VALUES LESS THAN ('2025-05-01'),
  PARTITION p2025_05 VALUES LESS THAN ('2025-06-01'),
  PARTITION p2025_06 VALUES LESS THAN ('2025-07-01'),
  PARTITION p2025_07 VALUES LESS THAN ('2025-08-01'),
  PARTITION p2025_08 VALUES LESS THAN ('2025-09-01'),
  PARTITION p2025_09 VALUES LESS THAN ('2025-10-01'),
  PARTITION p2025_10 VALUES LESS THAN ('2025-11-01'),
  PARTITION p2025_11 VALUES LESS THAN ('2025-12-01'),
  PARTITION p2025_12 VALUES LESS THAN ('2026-01-01'),
  PARTITION p2026_01 VALUES LESS THAN ('2026-02-01'),
  PARTITION p2026_02 VALUES LESS THAN ('2026-03-01'),
  PARTITION p2026_03 VALUES LESS THAN ('2026-04-01'),
  PARTITION p2026_04 VALUES LESS THAN ('2026-05-01'),
  PARTITION p2026_05 VALUES LESS THAN ('2026-06-01'),
  PARTITION p2026_06 VALUES LESS THAN ('2026-07-01'),
  PARTITION p2026_07 VALUES LESS THAN ('2026-08-01'),
  PARTITION p2026_08 VALUES LESS THAN ('2026-09-01'),
  PARTITION p2026_09 VALUES LESS THAN ('2026-10-01'),
  PARTITION p2026_10 VALUES LESS THAN ('2026-11-01'),
  PARTITION p2026_11 VALUES LESS THAN ('2026-12-01'),
  PARTITION p2026_12 VALUES LESS THAN ('2027-01-01'),
  PARTITION p2027_01 VALUES LESS THAN ('2027-02-01'),
  PARTITION p2027_02 VALUES LESS THAN ('2027-03-01'),
  PARTITION p2027_03 VALUES LESS THAN ('2027-04-01'),
  PARTITION p2027_04 VALUES LESS THAN ('2027-05-01'),
  PARTITION p2027_05 VALUES LESS THAN ('2027-06-01'),
  PARTITION p2027_06 VALUES LESS THAN ('2027-07-01'),
  PARTITION pmax    VALUES LESS THAN (MAXVALUE)
);
ANALYZE TABLE events;

-- New months. pmax catches everything after the last month; the procedure splits the next month off
-- it while pmax is still empty, which is quick. The event calls it on the 1st of every month.
DROP PROCEDURE IF EXISTS app_events_add_month;
DELIMITER //
CREATE PROCEDURE app_events_add_month()
BEGIN
  DECLARE last_end DATE;
  SELECT MAX(CAST(REPLACE(partition_description, '\'', '') AS DATE)) INTO last_end
  FROM information_schema.partitions
  WHERE table_schema = DATABASE() AND table_name = 'events' AND partition_description <> 'MAXVALUE';
  SET @ddl = CONCAT('ALTER TABLE events REORGANIZE PARTITION pmax INTO (PARTITION p',
    DATE_FORMAT(last_end, '%Y_%m'), ' VALUES LESS THAN (\'', last_end + INTERVAL 1 MONTH,
    '\'), PARTITION pmax VALUES LESS THAN (MAXVALUE))');
  PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
END //
DELIMITER ;
DROP EVENT IF EXISTS app_events_monthly;
CREATE EVENT app_events_monthly ON SCHEDULE EVERY 1 MONTH STARTS '2027-01-01 03:00:00'
  DO CALL app_events_add_month();

SELECT partition_name, table_rows FROM information_schema.partitions
WHERE table_schema = DATABASE() AND table_name = 'events' ORDER BY partition_ordinal_position;
