# Dana | DB102 performance experiments

Read [Tuning.md](evidence/Tuning.md) for the measured results. Dataset: shopdb (~10M orders and events), not the full 50M course target. The original team schema was left unchanged. Index experiments used dana_lab.

## Backend compatibility — cbfac9d

The repository integration test ran against isolated MySQL 8.4, Redis 7 and Elasticsearch 8.17, using the kit schema, app tables and two local products belonging to two merchants. The test URL used port 3028. Both runs passed (before.txt and after.txt), including split checkout, duplicate key retry, merchant isolation, cancellation and stock restoration. The second run used the nine secondary indexes recorded in audit.json. Test suite wall times are not performance benchmarks. Delivery/payment capture was not covered.

Azure EXPLAIN results in plans.json model the merchant order listing for stores 1 and 150. The endpoint sorts by id DESC. On the indexed copy, store 1 used PRIMARY and store 150 needed filesort. Ordering by created_at DESC instead used ix_dana_recent without filesort for both. This changes ordering semantics. Do not assume the kit's measured latency gain applies to this endpoint. No change to application ordering or shared indexes was deployed.

## Reproduction

Place the course kit at db102-kit-review beside this performance directory (kit commit 34935f0034e4e9786b345cb2b9d4cb390c659dec). Install PyMySQL and set up your own authorized local SSH forward on port 13307. Scripts prompt for the MySQL password. Adjust the user and database names for your own environment. Use an empty private lab schema. Never rerun the table creation against existing work.

Run measure.py before during a coordinated window. It inserts events. Use the new results directory as argument to lab.py, followup.py, storage.py and write_tax.py in sequence. Parameters and server identifiers are deliberately excluded from this evidence package. The report scripts contain dates and counts specific to this run. Refresh them before using with another dataset. experiments.sql is a separate manual example. The automated write study uses write_tax.py.
