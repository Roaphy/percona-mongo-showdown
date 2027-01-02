#!/usr/bin/env bash
# Install Percona Server for MongoDB 8.0 on Rocky Linux 9.
# Steps follow https://docs.percona.com/percona-server-for-mongodb/8.0/install/rocky-linux.html
set -euo pipefail

# 1. Repository
if ! rpm -q percona-release >/dev/null 2>&1; then
  dnf -y install https://repo.percona.com/yum/percona-release-latest.noarch.rpm
fi
percona-release enable psmdb-80 release

# The repo file comes back with http:// URLs and the mirror answers HTTP 499
# on them, so switch to https before the install transaction.
sed -i 's#http://repo.percona.com#https://repo.percona.com#g' /etc/yum.repos.d/percona-psmdb*.repo

# 2. Packages. The other Percona repos on this host are flaky (HTTP 499 from
#    the mirror) and are not needed here.
dnf -y --disablerepo=pdps-84-lts-release-x86_64 --disablerepo=prel-release-noarch \
       --disablerepo=ppg-18-release-x86_64 --disablerepo=ppg-18-release-noarch \
       --disablerepo=ps-84-lts-release-x86_64 \
       install percona-server-mongodb

# 3. THP, as the Percona page asks for the new TCMalloc
if [ -f /sys/kernel/mm/transparent_hugepage/enabled ]; then
  echo always > /sys/kernel/mm/transparent_hugepage/enabled 2>/dev/null || true
  echo always > /sys/kernel/mm/transparent_hugepage/defrag 2>/dev/null || true
fi

# 4. Start (the package does not start it for you)
systemctl enable --now mongod
sleep 5
mongod --version | sed -n '1,2p'
systemctl is-active mongod
