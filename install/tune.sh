#!/usr/bin/env bash
# Apply config/mongod.conf, make the one-node replica set primary,
# create the admin user, then restart with authorization on.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
CONF=/etc/mongod.conf
AUTH=(-u admin -p admin --authenticationDatabase admin)

# 0. The service must be up with auth still off for the steps below.
systemctl start mongod
for _ in $(seq 1 60); do
  [ "$(mongosh --quiet --eval 'db.adminCommand({hello:1}).isWritablePrimary' 2>/dev/null)" = "true" ] && break
  sleep 1
done

# 1. Percona's package default is a one-node replica set ("rs0"). Without
#    rs.initiate() the node stays "not primary" and refuses writes.
if repl_set="$(mongosh --quiet --eval 'db.adminCommand({getCmdLineOpts:1}).parsed.replication == null ? "" : db.adminCommand({getCmdLineOpts:1}).parsed.replication.replSetName' 2>/dev/null)" && grep -q rs0 <<<"$repl_set"; then
  mongosh --quiet --eval 'try { rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]}) } catch (e) { if (e.codeName !== "AlreadyInitialized") throw e }' >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do
    [ "$(mongosh --quiet --eval 'db.adminCommand({hello:1}).isWritablePrimary' 2>/dev/null)" = "true" ] && break
    sleep 1
  done
fi

# 2. Create the admin user while auth is still off (localhost exception).
if ! admin_user="$(mongosh --quiet --eval 'db.getSiblingDB("admin").getUser("admin")' 2>/dev/null)" || ! grep -q admin <<<"$admin_user"; then
  mongosh --quiet --eval '
    db.getSiblingDB("admin").createUser({
      user: "admin",
      pwd: "admin",
      roles: [
        { role: "userAdminAnyDatabase", db: "admin" },
        { role: "readWriteAnyDatabase", db: "admin" },
        { role: "clusterAdmin", db: "admin" }
      ]
    })'
fi

# 3. The internal key file that a replica set needs when auth is on.
if [ ! -f /etc/mongodb-keyfile ]; then
  openssl rand -base64 756 > /etc/mongodb-keyfile
  chown mongod:mongod /etc/mongodb-keyfile
  chmod 0400 /etc/mongodb-keyfile
fi

# 4. Install the tuned config (authorization on) and restart.
cp "$CONF" "$CONF.orig" 2>/dev/null || true
install -o mongod -g mongod -m 0644 "$HERE/../config/mongod.conf" "$CONF"
systemctl restart mongod
sleep 8

# 5. Report the settings that matter.
mongosh --quiet "${AUTH[@]}" --eval '
  const p = db.adminCommand({getCmdLineOpts: 1}).parsed;
  print("version     : " + db.version());
  print("primary     : " + db.adminCommand({hello:1}).isWritablePrimary);
  print("setName     : " + db.adminCommand({hello:1}).setName);
  print("cacheSizeGB : " + p.storage.wiredTiger.engineConfig.cacheSizeGB);
  print("bindIp      : " + p.net.bindIp);
  print("auth        : " + p.security.authorization);
  print("slowOpMs    : " + p.operationProfiling.slowOpThresholdMs);
  print("maxConns    : " + p.net.maxIncomingConnections);'
