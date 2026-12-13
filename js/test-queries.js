// Test queries. They look like the reads the xtrachain UI runs.
// Usage: mongosh -u admin -p admin --authenticationDatabase admin js/test-queries.js
const d = db.getSiblingDB("xtra");
const DAY = 86400000;

function timed(label, fn) {
  const t = Date.now();
  const r = fn();
  print(label + ": " + (Date.now() - t) + " ms");
  return r;
}

// 1. Newest backups for one host (UI list page).
timed("1. newest backups for host 42", () => {
  const chains = d.chains.find({ host_id: 42 }, { _id: 1 }).toArray().map((c) => c._id);
  return d.backups.find({ chain_id: { $in: chains }, taken_at: { $gt: new Date(Date.now() - 30 * DAY) } })
                  .sort({ taken_at: -1 }).limit(20).toArray();
});

// 2. Failed chains in the last week (dashboard tile).
timed("2. failed chains last 7 days", () => d.chains.aggregate([
  { $match: { status: "failed", started_at: { $gt: new Date(Date.now() - 7 * DAY) } } },
  { $group: { _id: "$host_id", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 10 }
]).toArray());

// 3. Restore-point search: nearest backup to a moment in time.
timed("3. restore point for chain 7777", () => d.backups.find({
  chain_id: 7777, taken_at: { $lte: new Date(Date.now() - 3 * DAY) }
}).sort({ taken_at: -1 }).limit(1).toArray());

// 4. Error events for a job (job log panel).
timed("4. error events for backup 123456", () => {
  const jobs = d.backup_jobs.find({ backup_id: 123456 }, { _id: 1 }).toArray().map((j) => j._id);
  return d.job_events.find({ job_id: { $in: jobs }, level: "error" }).sort({ at: 1 }).toArray();
});

// 5. Write path: the scheduler adds a job and an event.
timed("5. write path (job + event)", () => {
  const r = d.backup_jobs.insertOne({ backup_id: 123456, step: "ship",
    started_at: new Date(), duration_ms: 10, exit_code: 0 });
  d.job_events.insertOne({ job_id: r.insertedId, at: new Date(), level: "info", message: "shipped" });
  return r.insertedId;
});

// 6. Size report by engine over 30 days.
timed("6. size by engine, 30 days", () => d.backups.aggregate([
  { $match: { taken_at: { $gt: new Date(Date.now() - 30 * DAY) } } },
  { $lookup: { from: "chains", localField: "chain_id", foreignField: "_id", as: "c" } },
  { $unwind: "$c" },
  { $lookup: { from: "hosts", localField: "c.host_id", foreignField: "_id", as: "h" } },
  { $unwind: "$h" },
  { $group: { _id: "$h.engine", total: { $sum: "$size_bytes" }, n: { $sum: 1 } } }
]).toArray());

// Plan of query 1, for the record.
const chains = d.chains.find({ host_id: 42 }, { _id: 1 }).toArray().map((c) => c._id);
const plan = d.backups.find({ chain_id: { $in: chains }, taken_at: { $gt: new Date(Date.now() - 30 * DAY) } })
                      .sort({ taken_at: -1 }).limit(20).explain("executionStats");
print("query 1 plan: nReturned=" + plan.executionStats.nReturned +
      " keysExamined=" + plan.executionStats.totalKeysExamined +
      " docsExamined=" + plan.executionStats.totalDocsExamined +
      " execMs=" + plan.executionStats.executionTimeMillis);
