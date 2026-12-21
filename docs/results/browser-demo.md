# Browser rehearsal | 21 December 2026

Single interactive session on shopdb_full via the laptop SSH tunnel. React build and Express on the MySQL VM, separate Redis, MySQL search fallback. Operations showed Elasticsearch down. All HTTP responses below returned 200. Request time uses performance.now through body read. Action time estimates the following render opportunity via two requestAnimationFrame callbacks, without measuring physical display or all images. No concurrent workload or percentile claim.

| Flow | Request ms | From action ms | Target ms |
|---|---:|---:|---:|
| Earbuds search | 110 | 140 | <2000 |
| Store 198 with search | 190 | 209 | <1000 |
| Store 198 unfiltered | 125 | 145 | <1000 |
| Checkout | 222 | 467 including cart and orders | <1000 |
| Cancellation | 191 | 382 including orders | — |
| Merchant store 1 | 265 | 672 including default sales | <2000 |
| 30 days through 2026-09-12 | 209 | 250 | <2000 |
| 365 days through 2026-09-12 | 498 | 529 | <2000 |
| Admin stores, 200 approved | 91 + 128 + 84 | 376 | <2000 |
| Operations | 93 | 180 | <2000 |

Order 6000006 (S198-00000942), one Slim Denim Necklace. Pending then cancelled. Store displayed 674 units before and after. The 195.3 ms in the lab is a separate API-only trial. No merchant mutations, cross-tenant writes or recovery tests in this browser session.
