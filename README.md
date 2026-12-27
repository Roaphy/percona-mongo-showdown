# percona-mongo-showdown

[![MongoDB](https://img.shields.io/badge/MongoDB-8.0-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/docs/v8.0/)
[![Percona](https://img.shields.io/badge/Percona%20Server%20for%20MongoDB-8.0.38-0067B1)](https://docs.percona.com/percona-server-for-mongodb/8.0/)
[![Platform](https://img.shields.io/badge/platform-Rocky%20Linux%209-FCC624?logo=linux&logoColor=black)](#the-machine)
[![Replica set](https://img.shields.io/badge/topology-1--node%20replica%20set%20rs0-informational)](#the-machine)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

Percona Server for MongoDB 8.0 on a Rocky Linux 9 VM: install, tuning for the
xtrachain workload, a dummy-data test, and the numbers it produced.

Everything here was run on the VM `xbm-db-stress` on 2026-12-13, on the cleaned
box, with the MySQL service stopped so the two engines did not share RAM.

## At a glance

| What | Result |
| --- | --- |
| Engine | Percona Server for MongoDB 8.0.38-16 |
| Box | 4 vCPU, 8 GB RAM, one virtual disk |
| Test data | 2M backups, 6M jobs, 12M events — 1717 MB data + 1420 MB index |
| Load time | 5 min 53 s |
| Read | **831 ops/s** (8 workers, 45 s) |
| Write | 454 ops/s, one journal commit per operation |
| UI read (query 1) | **7 ms warm**, index-only plan |
| 30-day report (query 6) | 92.7 s — the one bad number, see below |

## Contents

- [The machine](#the-machine)
- [Install](#install)
- [Tuning](#tuning)
- [Dummy data](#dummy-data)
- [Test results](#test-results)
- [Benchmark](#benchmark)
- [Troubleshooting](#troubleshooting)
- [What to change for production](#what-to-change-for-production)
- [Files](#files)
- [Sources](#sources)
- [License](#license)

## The machine

| Item | Value |
| --- | --- |
| VM | `xbm-db-stress` (VMware Workstation, NAT) |
| OS | Rocky Linux 9.9 (Blue Onyx) |
| CPU | 4 vCPU |
| RAM | 8 GB (4 GB swap) |
| Disk | 55 GB single virtual disk, `/` |
| SELinux | permissive |
| Installed | `db version v8.0.38-16`, package `percona-server-mongodb` |
| Data dir | `/var/lib/mongo` |
| Config | `/etc/mongod.conf` |
| Service | `mongod` |
| Topology | one-node replica set `rs0` (Percona's package default) |

## Install

Follows <https://docs.percona.com/percona-server-for-mongodb/8.0/install/rocky-linux.html>:

```bash
dnf -y install https://repo.percona.com/yum/percona-release-latest.noarch.rpm
percona-release enable psmdb-80 release
dnf -y install percona-server-mongodb
systemctl enable --now mongod
```

Three things this host needed, all in `install/`:

1. **HTTPS for the repo.** The psmdb repo file that `percona-release` writes
   uses `http://repo.percona.com`, and the mirror answers HTTP 499 and resets
   the connection on the metadata files. Switching the repo URLs to `https://`
   and raising `timeout`/`retries` in `/etc/dnf/dnf.conf` fixed it.
2. **`rs.initiate()`.** The Percona package ships `/etc/mongod.conf` with
   `replication.replSetName: rs0`. Without `rs.initiate()` the node answers
   every write with `not primary` and `rs.status()` says
   `no replset config has been received`. `install/tune.sh` does the initiate
   and waits for `isWritablePrimary`.
3. **A key file.** With authorization enabled on a replica set, mongod refuses
   to start: `BadValue: security.keyFile is required when authorization is
   enabled with replica sets`. `install/tune.sh` creates
   `/etc/mongodb-keyfile` with `openssl rand -base64 756`, owner `mongod`, mode
   `0400`.

The admin user must be created while auth is still off (the localhost
exception), and only then is `security.authorization: enabled` written and the
service restarted. `install/tune.sh` does it in that order.

## Tuning

The values are sized for **this app**: xtrachain is a small OLTP workload — a
web UI that reads and writes single documents (backup list, job log, restore
point), a scheduler that inserts a few documents every 15 minutes, and bursty
backup jobs.

Rows marked **(default)** keep the upstream MongoDB 8.0 value, or the value that
Percona's package already sets. They are listed because a reader should see
them. Every other row is a change.

| Setting | Value | Default | Why |
| --- | --- | --- | --- |
| `storage.wiredTiger.engineConfig.cacheSizeGB` | 3.5 **(default)** | 0.5 × (RAM − 1 GB) = 3.5 | MongoDB's own rule, and the computed default on 8 GB. The docs say do not go above it, because connections, sorts and the filesystem cache need the rest. |
| `storage.wiredTiger.engineConfig.journalCompressor` | snappy **(default)** | snappy | Journal writes are the latency path; snappy is cheap. |
| `storage.wiredTiger.collectionConfig.blockCompressor` | snappy **(default)** | snappy | Right for this box: less I/O on a slow virtual disk. |
| `storage.wiredTiger.indexConfig.prefixCompression` | true **(default)** | true | Shorter index keys, fewer index pages to read. |
| `net.bindIp` | 127.0.0.1 **(default)** | 127.0.0.1 | The UI and the app run on this host. |
| `net.maxIncomingConnections` | 200 | 65536 | Far above the app's need, still cheap, and it caps a connection flood. |
| `operationProfiling.mode` / `slowOpThresholdMs` | slowOp / 100 **(default)** | slowOp / 100 | Logs every operation over 100 ms; the UI queries should be under 10 ms. |
| `systemLog.logRotate` | reopen | rename | `logrotate` can move the file without restarting mongod. |
| `security.authorization` | enabled | disabled | SCRAM auth, not an open database. |
| `security.keyFile` | /etc/mongodb-keyfile | none | Required with auth on a replica set. |
| `replication.replSetName` | rs0 **(default, package)** | rs0 | Percona sets it. Kept: transactions and change streams need it. |
| `storage.dbPath`, `systemLog.path`, `net.port` | /var/lib/mongo, /var/log/mongo/mongod.log, 27017 **(default, package)** | same | Package defaults on RHEL, written out so the file is complete. |
| `setParameter.diagnosticDataCollectionEnabled` | false | true | No vendor telemetry from this lab box. |

Check the result:

```bash
mongosh -u admin -p admin --authenticationDatabase admin --eval \
  'db.adminCommand({getCmdLineOpts:1}).parsed'
```

## Dummy data

`js/schema.js` creates the collections and the indexes the UI needs:
`chains {host_id, started_at}`, `chains {status, started_at}`,
`backups {chain_id, taken_at}`, `backups {status}`, `backup_jobs {backup_id}`,
`job_events {job_id, at}`, `job_events {level}`.

`js/dummy-data.js` inserts with `insertMany` in batches of 10,000, numeric
`_id` so the references stay simple:

| Collection | Documents | Time | Data + index |
| --- | --- | --- | --- |
| `app_users` | 500 | 0.0 s | small |
| `hosts` | 500 | 0.0 s | small |
| `chains` | 20,000 | 0.4 s | 1 + 2 MB |
| `backups` | 2,000,000 | 31.4 s | 59 + 149 MB |
| `backup_jobs` | 6,000,000 | 107.0 s | 144 + 300 MB |
| `job_events` | 12,000,000 | 213.8 s | 201 + 962 MB |

Total: **1717 MB of data and 1420 MB of index**, in **5 min 53 s**. The events
collection is large on indexes: the `{job_id, at}` index alone is about 960 MB
for 12M documents.

## Test results

`js/test-queries.js` runs six operations that look like the UI's reads.

| Query | Time |
| --- | --- |
| 1. Newest backups for one host (30 days, 20 docs) | 62 ms cold, **7 ms warm** |
| 2. Failed chains in the last week | 86 ms |
| 3. Restore point: nearest backup to a moment | 6 ms |
| 4. Error events for one job | 26 ms |
| 5. Write path: insert a job and an event | 18 ms |
| 6. Size by engine over 30 days | 92.7 s warm, 98.4 s cold |

Query 1 is an index-only plan: `nReturned=20 keysExamined=39 docsExamined=20`,
`executionTimeMillis=1` inside the server. The extra milliseconds are the
client and the round trips.

Query 6 is the problem. Two `$lookup` stages over roughly 1M documents in
`backups` cost about 90 s, even with the indexes in cache. This is the classic
MongoDB aggregation trap: `$lookup` is a per-document nested loop, not a hash
join. The fixes, in order of preference:

1. Copy `engine` (and `host_id`) into `backups` when the document is written.
   Then query 6 is one `$match` and one `$group` on an index, under a second.
2. Pre-aggregate: a nightly job writes daily totals per host into a
   `size_daily` collection, and the UI reads that.
3. If the read is rare, `$match` on `taken_at`, `$group` by `chain_id` first
   (so `$lookup` runs once per chain, not once per backup), then map the
   chains to engines.

## Benchmark

`bench/run-bench.sh` starts 8 `mongosh` workers, one connection each, and has
them run for 45 s. Two modes:

| Mode | Operations | Ops/s | What one op is |
| --- | --- | --- | --- |
| Read | 37,387 | 831 | the query-1 read: 40-chain `$in`, date filter, sort, limit 20 |
| Write | 20,440 | 454 | `insertOne` into `backup_jobs` plus `insertOne` into `job_events`, `w:1` |

This is not sysbench or pgbench, so compare it with the other two repos only as
"same box, same 45 s, 8 clients". The read is heavier than a primary-key point
read, and each write is two documents with a journal commit at `w:1`.

## Troubleshooting

**Writes fail with `not primary` and `rs.status()` says
`no replset config has been received`.** The package sets `replSetName: rs0`
but does not initiate the set. Run `rs.initiate()` and wait for
`isWritablePrimary`.

**mongod will not start: `security.keyFile is required when authorization is
enabled with replica sets`.** Create `/etc/mongodb-keyfile` with
`openssl rand -base64 756`, `chown mongod:mongod`, `chmod 400`.

**`createUser` is refused.** Create the admin user before you set
`security.authorization: enabled`. The first user goes in through the localhost
exception.

**dnf stops with HTTP 499.** The psmdb repo file uses plain HTTP. Change it to
`https://repo.percona.com` and raise `timeout` and `retries` in
`/etc/dnf/dnf.conf`.

**A report takes 90 s.** Check for `$lookup` in the pipeline. It is a
per-document loop. Denormalise the field you group by, or pre-aggregate.

## What to change for production

- **Cache**: leave `cacheSizeGB` at the default 50% of (RAM − 1 GB) unless you
  have measured the working set. Above that value, mongod competes with the
  filesystem cache and the OS starts to swap or the OOM killer arrives.
- **Indexes**: keep the compound indexes but review them with
  `db.collection.aggregate([{$indexStats:{}}])`. The events index is the
  biggest object on this box; a TTL index on old `job_events` would bound it.
- **Denormalise for reports**: never `$lookup` over millions of documents in a
  request path. Copy the fields you group by into the document, or pre-aggregate.
- **Replica set**: one node is fine for testing and gives transactions, but a
  real deployment needs three members for a majority and an automatic failover.
- **Backups**: `mongodump` is not a production backup. For PITR, use the oplog
  and `mongodump --oplog`, or the Percona Backup for MongoDB tool
  (`percona-backup-mongodb`).
- **Watch**: `db.currentOp()`, `db.serverStatus().opcounters`, the profiler
  (already on at 100 ms), and `db.serverStatus().wiredTiger.cache` for the
  cache fill ratio.

## Files

```
install/install-percona-mongo80.sh   install from the Percona repo
install/tune.sh                      replica set, admin user, tuning, auth
config/mongod.conf                   the settings
js/schema.js                         collections and indexes
js/dummy-data.js                     the generator
js/test-queries.js                   the six test queries
bench/worker.js                      one benchmark worker
bench/run-bench.sh                   the parallel runner
results/                             raw output from this VM
```

## Sources

- Install on Rocky Linux:
  <https://docs.percona.com/percona-server-for-mongodb/8.0/install/rocky-linux.html>
- Connect and create users:
  <https://docs.percona.com/percona-server-for-mongodb/8.0/connect.html>
- Configuration file options:
  <https://www.mongodb.com/docs/v8.0/reference/configuration-options/>
- WiredTiger cache size rule: <https://www.mongodb.com/docs/v8.0/faq/storage/>
- Production notes:
  <https://www.mongodb.com/docs/v8.0/administration/production-notes/>

## License

Apache-2.0 — see [LICENSE](LICENSE).

The numbers come from one lab VM with dummy data. Use them as a guide for the
shape of the workload, not as a guarantee for your hardware.

---

Part of a three-engine test on the same VM:
[PostgreSQL](https://github.com/Roaphy/percona-pg-showdown) ·
[MySQL](https://github.com/Roaphy/percona-mysql-showdown) ·
[MongoDB](https://github.com/Roaphy/percona-mongo-showdown)
