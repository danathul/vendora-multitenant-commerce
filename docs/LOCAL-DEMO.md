# Local demonstration

Use the disposable Docker environment from the README. After the site starts, run the following from the repository root. The first command creates Kibana once. On later starts use docker start dana-lab-kibana instead.

    docker run -d --name dana-lab-kibana --network danaisolated_default -p 127.0.0.1:5601:5601 -e ELASTICSEARCH_HOSTS=http://elastic:9200 -e NODE_OPTIONS=--max-old-space-size=512 -e TELEMETRY_ENABLED=false docker.elastic.co/kibana/kibana:8.17.0
    node performance/search-proof.cjs
    node performance/discover.cjs

Wait for http://127.0.0.1:5601/api/status to report available before running the scripts. They use local ports 3047, 19328 and 5601. The fixture SKU is sku42. The script writes search.json, kibana.json and discover.json in the current directory. The stored search is created only if missing.

1. Search for sku42 in the local shop. Show the product, the primary search counter difference and the new log row.
2. Open [Discover](http://127.0.0.1:5601/app/discover#/view/vendora-local-products). Choose the last 15 minutes and Refresh query. Expand GET /api/products and show status, ms and @timestamp. The unfiltered HTTP log cannot identify search terms.
3. Open Admin → Operations. The counters sample every 10 s. To reproduce the warning run the command below only on the disposable local MySQL. The transaction reads one order without changing it. Wait for WARNING and then OK. History is in memory.

    docker exec -it danaisolated-mysql-1 mysql -uapp -p shopdb -e "START TRANSACTION READ ONLY; SELECT id FROM orders LIMIT 1; SELECT SLEEP(49); ROLLBACK;"

The isolated monitor has PROCESS, performance_schema read and SHOW VIEW on local shopdb. Keep the app login separate. The lab launcher rotates the local monitor password on restart. For permission checks on a shared service coordinate with its owner.

## Evidence still needed from the team

Record the actual full-scale checkout and store-specific timings, tenant rejection, live backup schedule and redacted log. In the replication experiment capture SHOW REPLICA STATUS and SELECT @@GLOBAL.gtid_executed together with the lag test. Never run crash scripts on the shared database.

## Course objectives in Performance Lab

Admin → Performance Lab → Course objectives presents recorded experiments for T01 through T09. Each chapter includes the original outputs under Source files. The chapter controls select saved cases. They never create indexes, change inventory, crash databases or trigger failovers. The scenario summaries refer to the evidence checked into this revision.

Run node performance/course-data.cjs from the repository root after replacing evidence. Review the explanatory text and scenario labels in performance/dashboard/course.js against the new files before publishing. The compact export includes the chapter sources. Use Azure → Export comparison for the full checkout replay and Admin → Operations for current local alerts.
