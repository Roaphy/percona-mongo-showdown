// Dummy data: 500 hosts, 20k chains, 2M backups, 6M jobs, 12M events.
// Same shape and counts as the PostgreSQL and MySQL tests.
// Usage: mongosh -u admin -p admin --authenticationDatabase admin js/dummy-data.js
const d = db.getSiblingDB("xtra");
const BATCH = 10000;
const DAY = 86400000;
const now = Date.now();

function bulk(coll, docs) {
  if (docs.length === 0) return;
  d[coll].insertMany(docs, { ordered: false, writeConcern: { w: 1 } });
}

function t0() { return Date.now(); }
function report(label, n, start) {
  const s = (Date.now() - start) / 1000;
  print(label + ": " + n + " docs in " + s.toFixed(1) + " s (" + Math.round(n / s) + " docs/s)");
}

// --- users and hosts -----------------------------------------------------
let start = t0();
let batch = [];
for (let i = 1; i <= 500; i++) {
  batch.push({ _id: i, email: "user" + i + "@example.com",
               role: ["admin", "operator", "viewer"][i % 3],
               created_at: new Date(now - i * DAY) });
}
bulk("app_users", batch);
report("app_users", 500, start);

start = t0();
batch = [];
for (let i = 1; i <= 500; i++) {
  batch.push({ _id: i, name: "db-" + i,
               address: "10.20." + (Math.floor(i / 250) + 1) + "." + (i % 250 + 1),
               engine: i % 4 === 0 ? "postgres" : "mysql",
               version: i % 4 === 0 ? "18.7.1" : "8.4.13",
               created_at: new Date(now - i * DAY) });
}
bulk("hosts", batch);
report("hosts", 500, start);

// --- chains: one every 259 s, so 20k chains cover 60 days --------------
start = t0();
batch = [];
for (let n = 1; n <= 20000; n++) {
  const started = new Date(now - n * 259 * 1000);
  batch.push({ _id: n, host_id: 1 + (n % 500),
               kind: n % 60 === 0 ? "full" : "incremental",
               base_lsn: n * 8192 + 100000,
               started_at: started,
               finished_at: new Date(started.getTime() + (10 + (n % 90)) * 1000),
               size_bytes: 200000 + (n * 7919) % 1800000,
               status: n % 97 === 0 ? "failed" : (n % 89 === 0 ? "running" : "ok") });
  if (batch.length === BATCH) { bulk("chains", batch); batch = []; }
}
bulk("chains", batch);
report("chains", 20000, start);

// --- backups: 100 per chain ---------------------------------------------
start = t0();
let id = 0;
batch = [];
for (let c = 1; c <= 20000; c++) {
  const chainStart = now - c * 259 * 1000;
  const baseLsn = c * 8192 + 100000;
  for (let b = 1; b <= 100; b++) {
    id++;
    batch.push({ _id: id, chain_id: c, lsn: baseLsn + b,
                 taken_at: new Date(chainStart + b * 37000),
                 duration_ms: 50 + (b * 13) % 4000,
                 size_bytes: 100000 + (b * 104729) % 900000,
                 compressed: ["none", "zstd", "lz4"][b % 3],
                 status: b % 211 === 0 ? "failed" : "ok" });
    if (batch.length === BATCH) { bulk("backups", batch); batch = []; }
  }
}
bulk("backups", batch);
report("backups", id, start);

// --- jobs: 3 per backup --------------------------------------------------
start = t0();
id = 0;
batch = [];
const steps = ["stream", "prepare", "verify"];
for (let b = 1; b <= 2000000; b++) {
  const takenAt = now - (1 + Math.floor((b - 1) / 100)) * 259 * 1000 + ((b - 1) % 100 + 1) * 37000;
  for (let j = 1; j <= 3; j++) {
    id++;
    batch.push({ _id: id, backup_id: b, step: steps[j - 1],
                 started_at: new Date(takenAt + j * 20000),
                 duration_ms: 20 + (b % 900),
                 exit_code: (j === 3 && b % 211 === 0) ? 1 : 0 });
    if (batch.length === BATCH) { bulk("backup_jobs", batch); batch = []; }
  }
}
bulk("backup_jobs", batch);
report("backup_jobs", id, start);

// --- events: 2 per job ---------------------------------------------------
start = t0();
id = 0;
batch = [];
for (let j = 1; j <= 6000000; j++) {
  const jobStart = now - 60 * DAY + j * 1000;
  for (let e = 1; e <= 2; e++) {
    id++;
    batch.push({ _id: id, job_id: j,
                 at: new Date(jobStart + e * 1000),
                 level: (e === 2 && j % 173 === 0) ? "error" : "info",
                 message: "step event " + e });
    if (batch.length === BATCH) { bulk("job_events", batch); batch = []; }
  }
}
bulk("job_events", batch);
report("job_events", id, start);

// --- summary -------------------------------------------------------------
["app_users", "hosts", "chains", "backups", "backup_jobs", "job_events"].forEach((c) => {
  const s = d.getCollection(c).stats();
  print(c + ": " + s.count + " docs, " + (s.totalIndexSize / 1048576).toFixed(0) + " MB index, "
        + (s.storageSize / 1048576).toFixed(0) + " MB data");
});
