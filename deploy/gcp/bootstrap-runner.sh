#!/usr/bin/env bash
set -euo pipefail
if test -f /opt/guangmo-runner/bootstrap-complete; then
  exit 0
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y ca-certificates curl gnupg git python3 jq sqlite3 unzip build-essential

# Node 24 via NodeSource
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt-get install -y nodejs

# GitHub CLI
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list
apt-get update -qq
apt-get install -y gh

# pnpm, lark-cli, codex CLI
npm install -g pnpm@10 @larksuite/cli @openai/codex

# Dedicated unprivileged runner user
if ! id -u runner >/dev/null 2>&1; then
  useradd -m -s /bin/bash runner
fi
mkdir -p /srv/runner /etc/guangmo-runner /opt/guangmo-runner
chown -R runner:runner /srv/runner
chmod 750 /etc/guangmo-runner
chown root:runner /etc/guangmo-runner

touch /opt/guangmo-runner/bootstrap-complete
