// One benchmark worker. MODE=read|write, DURATION=seconds, WORKER=id.
// Prints one line: "<ops> <seconds>".
const d = db.getSiblingDB("xtra");
const mode = process.env.MODE || "read";
const duration = Number(process.env.DURATION || 45);
const worker = Number(process.env.WORKER || 1);
const DAY = 86400000;
const deadline = Date.now() + duration * 1000;
let ops = 0;
const start = Date.now();

// Each worker uses a different host so the reads do not all hit one index range.
const hostId = 1 + (worker * 37) % 500;
const chains = d.chains.find({ host_id: hostId }, { _id: 1 }).toArray().map((c) => c._id);

while (Date.now() < deadline) {
  if (mode === "read") {
    d.backups.find({ chain_id: { $in: chains }, taken_at: { $gt: new Date(Date.now() - 30 * DAY) } })
             .sort({ taken_at: -1 }).limit(20).toArray();
  } else {
    const r = d.backup_jobs.insertOne({ backup_id: 123456, step: "ship",
      started_at: new Date(), duration_ms: 10, exit_code: 0 });
    d.job_events.insertOne({ job_id: r.insertedId, at: new Date(), level: "info", message: "shipped" });
  }
  ops++;
}
print(ops + " " + ((Date.now() - start) / 1000).toFixed(2));
