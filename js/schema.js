// Schema and indexes for the dummy-data test: a simplified xtrachain model.
// Percona Server for MongoDB 8.0, database "xtra".
// Usage: mongosh -u admin -p admin --authenticationDatabase admin js/schema.js
const d = db.getSiblingDB("xtra");

d.dropDatabase();

d.createCollection("app_users");
d.createCollection("hosts");
d.createCollection("chains");
d.createCollection("backups");
d.createCollection("backup_jobs");
d.createCollection("job_events");

// The indexes the UI needs. Numeric _id keeps the references simple.
d.chains.createIndex({ host_id: 1, started_at: -1 });
d.chains.createIndex({ status: 1, started_at: -1 });
d.backups.createIndex({ chain_id: 1, taken_at: -1 });
d.backups.createIndex({ status: 1 });
d.backup_jobs.createIndex({ backup_id: 1 });
d.job_events.createIndex({ job_id: 1, at: 1 });
d.job_events.createIndex({ level: 1 });

print("collections: " + d.getCollectionNames().sort().join(", "));
