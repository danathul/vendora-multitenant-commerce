-- Store 1, kit reference date 2026-09-13. Preserve matches before the partition split.
SELECT COUNT(*) FROM events e WHERE e.store_id = 1 AND e.event_type = 'checkout_started' AND e.occurred_at >= DATE_SUB('2026-09-13', INTERVAL 7 DAY)
  AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed' AND x.occurred_at >= '2026-09-01')
  AND NOT EXISTS (SELECT 1 FROM events x WHERE x.session_id = e.session_id AND x.event_type = 'order_placed' AND x.occurred_at < '2026-09-01');
