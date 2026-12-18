# T08: Replication and failover (extra)

Vendora runs on one MySQL server. This page answers two questions with a test: what would a second server
give us, and what would it cost? `ops/replication_test.py` builds a primary and a replica, loads them,
kills the primary with `kill -9` and promotes the replica. Both servers are temporary (ports 3321 and 3322).

## 1. Setup

| Setting | Why |
| --- | --- |
| `gtid_mode = ON`, `SOURCE_AUTO_POSITION = 1` | Every transaction has a global id, so a promoted replica knows what it has. No file names and positions by hand |
| `super_read_only = ON` on the replica | Nobody can write to it by mistake, root included |
| Semi-synchronous plugins | The primary answers COMMIT only after a replica has received the transaction |

## 2. Results

8 connections, 4 seconds of orders, then `kill -9` (`docs/results/T08-replication.txt`):

| | Asynchronous | Semi-synchronous |
| --- | --- | --- |
| Acknowledged orders | 4,677 (1,169/s) | 4,989 (1,247/s) |
| Missing after the failover | 0 | 0 |
| Time to promote the replica | 2.4 s | 2.4 s |

- **Read your own write:** 200 of 200 reads on the replica, right after COMMIT, did not find the new order yet. It appeared
  after 4.0 ms (median), 10.0 ms at most.
- **Writes on the replica** are refused (error 1290).
- **What this test cannot show:** the asynchronous run lost nothing, but nothing guarantees that. Both servers are on one machine, so an
  order reaches the replica almost at once, and `kill -9` stops the process, not the network. Between two machines, what had not
  been sent is lost. For the same reason semi-synchronous looks free here: it adds one network round trip to each COMMIT.

## 3. What we decided

- **For losing no order when a whole server dies, replication must be semi-synchronous.** Asynchronous replication
  may lose what had not been sent yet. `innodb_flush_log_at_trx_commit = 1` does not help: those orders are safe, but on
  the dead server.
- **Reads that follow the user's own write stay on the primary**: cart, checkout, "Your orders", the merchant's
  dashboard. A replica may serve the catalogue, the sales report and the Operations page, where a few
  milliseconds of delay do not matter.
- **A replica is not a backup.** A wrong `DELETE` reaches it just as fast. [T07](T07-recovery-plan.md) stays as it is.
- Failover in the test is a script. In production an orchestrator (InnoDB Cluster with MySQL Router) would also
  stop the old primary from coming back and taking writes.

The application does not use a replica yet: on one laptop it would only take memory from the buffer pool.
