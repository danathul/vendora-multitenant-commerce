# T06: Partitioning and sharding

Dana first compared two copies of `events` on the lab data, one split by month: a week's query fell from 1,848 to 120 ms
([Tuning.md](../performance/evidence/Tuning.md), "T06"). This page applies it to the real table at full scale.
We found no T06 slides, so the structure is our own.

## 1. What we partition, and what we do not

| Table | Decision | Why |
| --- | --- | --- |
| `events`, 44 M rows | **By month** on `occurred_at` (`sql/t06_partition_events.sql`) | Largest table, only grows, most questions are about recent days, old months can go as a whole |
| `orders`, `order_items`, `payments` | Not partitioned | MySQL does not allow foreign keys on a partitioned table. We will not give up the guarantee that every item has an order. With the T02 indexes a store's page takes 2 ms anyway |

**Why by month and not by tenant.** Splitting by tenant would put 12 % of all rows into store 1's partition, and it would
not help to delete old data. The index `(store_id, occurred_at, …)` already finds one store quickly.

**What it costs in the schema.** MySQL wants the partition column in every unique key, so the primary key becomes
`(id, occurred_at)`. MySQL no longer guarantees that `id` alone is unique; AUTO_INCREMENT does in practice. No other
table refers to `events`.

## 2. Measured on 44 million rows

Both sides have the T02 indexes. Median of 3 runs (`docs/results/T06-shopdb_full.txt`).

| Query | Plain | Partitioned | Rows read | Partitions read |
| --- | --- | --- | --- | --- |
| All stores, last 7 days | 8,579 ms | **590 ms** | 44,005,337 → 933,543 | 11 of 35 |
| All stores, one month | 18,410 ms | **3,341 ms** | 44,005,337 → 2,153,302 | 1 of 35 |
| The same month, written as `DATE_FORMAT(occurred_at, …) = '2026-06'` | 23,156 ms | 60,244 ms | 44,005,337 | **35 of 35** |
| Store 1, last 7 days | 47 ms | 40 ms | 65,348 | 11 of 35 |
| One session, no date | 0.48 ms | 0.78 ms | 5 | **35 of 35** |
| One session, with its day | 0.30 ms | 0.43 ms | 5 | 1 of 35 |

| Remove September 2024 (1,081,785 rows) | Time |
| --- | --- |
| `DELETE` | About 36 s (measured: 29,945 rows/s) |
| `EXCHANGE PARTITION` into its own table | **0.06 s** |

- **Pruning helps questions about time over all stores**: 5 to 15 times faster. "Last 7 days" reads 11 partitions because it has no end date; the
  nine future months are empty.
- **A function on the column switches pruning off**, and then the partitioned table is slower. Always write
  `occurred_at >= … AND occurred_at < …`.
- **It does not speed up one store or one session.** Those use the T02 indexes. A lookup without a date must look into all 35
  partitions: 0.3 ms more. So partitioning is added to the indexes; it does not replace them.
- **The order matters.** On the lab data (`docs/results/T06-order.txt`):

| Order | Time | Data | Indexes |
| --- | --- | --- | --- |
| Indexes, then partitions | 283 s | 864 MB | 2,194 MB |
| **Partitions, then indexes** | **219 s** | 864 MB | **1,397 MB** |

  Partitioning copies the table row by row and fills existing indexes in random order, which leaves half-empty pages. An index created
  afterwards is built sorted. At full scale we had partitioned last: `events` grew from 10.4 to 14.9 GB. **So run
  `sql/t06_partition_events.sql` first, then `sql/t02_indexes.sql`.**

## 3. Keeping it running

- `pmax` takes everything after the last named month, so an INSERT never fails.
- The MySQL event `app_events_monthly` calls `app_events_add_month()` on the 1st of every month, which splits the next month
  off `pmax` while it is empty. Check it once a month with the last query of `sql/t06_partition_events.sql`.
- Old months: `EXCHANGE PARTITION` moves one to its own table for an archive, `DROP PARTITION` deletes it.
  Nothing deletes data automatically: how long to keep the clickstream is a business decision.

## 4. Sharding (extra)

One server is enough for this dataset. `ops/sharding_test.py` shows what would change if it were not
(`docs/results/T06-sharding.txt`).

| Rule for 4 shards (orders per shard) | 1 | 2 | 3 | 4 | Busiest, compared with the average |
| --- | --- | --- | --- | --- | --- |
| Hash: `tenant_id % 4` | 21.3 % | 32.4 % | 23.6 % | 22.7 % | 1.30 |
| Range: 45 tenants each | 74.2 % | 15.8 % | 7.0 % | 3.0 % | 2.97 |
| **Directory: biggest tenants placed first** | 25.0 % | 25.0 % | 25.0 % | 25.0 % | **1.00** |

- **Shard key: `tenant_id`.** It is on every row, every merchant query has it, and one checkout transaction for a store stays on one
  server.
- **Placement: a directory** (tenant → shard). It is the only rule that can give store 1 its own place, and that can move a tenant.
- The test moves tenant 89 (3,034 orders) to the other shard: copy, compare count, revenue and checksum, switch the directory, delete the old
  rows. That tenant could not write for 0.2 s; the others were not affected.
- **What gets harder:** a platform report asks every shard and adds the results; a bag with stores on two shards needs two transactions, so one
  half can fail (a saga would have to undo it); ids must be unique over all shards (we use odd and even numbers).

**Decision:** not now. Everything fits on one server, and one transaction per checkout is worth more than the extra capacity. The tables are
ready for it because `tenant_id` is everywhere.
