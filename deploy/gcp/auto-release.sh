#!/usr/bin/env bash
# Run as root on the production VM to deploy a new image tag in-place with backup and rollback.
set -euo pipefail
release=${1:?release tag required}
if [[ ! "$release" =~ ^[a-zA-Z0-9._-]+$ ]]; then
  echo "Invalid release tag: $release" >&2
  exit 1
fi
cd /opt/guangmo
test "$(stat -c %a .env)" = 600
prev_release=$(sed -n 's/^RELEASE=//p' .env | tail -n 1)
site_host=$(sed -n 's/^SITE_HOST=//p' .env | tail -n 1)
test -n "$site_host"

echo "[auto-release] Backing up database before deploying $release (previous: ${prev_release:-none})"
if systemctl list-unit-files guangmo-backup.service >/dev/null 2>&1; then
  systemctl start guangmo-backup.service || echo "[auto-release] Backup service warning (continuing)" >&2
fi

set_release() {
  local target=$1
  python3 -c '
import pathlib, re, sys
target = sys.argv[1]
env_path = pathlib.Path("/opt/guangmo/.env")
text = env_path.read_text()
if re.search(r"^RELEASE=.*$", text, re.M):
    text = re.sub(r"^RELEASE=.*$", f"RELEASE={target}", text, count=1, flags=re.M)
else:
    text = text.rstrip("\n") + f"\nRELEASE={target}\n"
tmp = pathlib.Path("/opt/guangmo/.env.next")
tmp.write_text(text)
tmp.chmod(0o600)
tmp.replace(env_path)
' "$target"
}

verify_health() {
  for attempt in $(seq 1 24); do
    if curl -fsS --max-time 5 "https://${site_host}/api/health/ready" >/dev/null; then
      return 0
    fi
    sleep 5
  done
  return 1
}

prune_old_images() {
  local keep_current=$1
  local keep_prev=${2:-}
  local image_prefix
  image_prefix=$(sed -n 's/^IMAGE_PREFIX=//p' /opt/guangmo/.env | tail -n 1)
  docker container prune -f >/dev/null 2>&1 || true
  if [[ -n "$image_prefix" ]]; then
    while IFS= read -r ref; do
      [[ -z "$ref" ]] && continue
      local tag=${ref##*:}
      if [[ "$tag" == "$keep_current" || ( -n "$keep_prev" && "$tag" == "$keep_prev" ) ]]; then
        continue
      fi
      docker image rm "$ref" >/dev/null 2>&1 || true
    done < <(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^${image_prefix}/(api|worker|web):" || true)
  fi
  docker image prune -f >/dev/null 2>&1 || true
}

# Reclaim stopped containers and dangling layers before pulling the new release.
docker container prune -f >/dev/null 2>&1 || true
docker image prune -f >/dev/null 2>&1 || true

set_release "$release"
if /opt/guangmo/release.sh && verify_health; then
  echo "[auto-release] Release $release is healthy at https://${site_host}"
  echo "[auto-release] Pruning old images (keeping $release and ${prev_release:-none})"
  prune_old_images "$release" "$prev_release"
  exit 0
fi

echo "[auto-release] Release $release failed health check" >&2
if [[ -n "$prev_release" && "$prev_release" != "$release" ]]; then
  echo "[auto-release] Rolling back to $prev_release" >&2
  set_release "$prev_release"
  /opt/guangmo/release.sh || true
fi
exit 1
