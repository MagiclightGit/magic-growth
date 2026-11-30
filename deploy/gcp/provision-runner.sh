#!/usr/bin/env bash
# Dedicated always-on GCP VM for Feishu AI-native workflow (intake / develop / sync).
# Isolated from the production guangmo-growth VM (no inbound web ports; IAP SSH only).
set -euo pipefail
project=magiclight-2025
region=${GCP_REGION:-asia-southeast1}
zone=${GCP_ZONE:-${region}-b}
network=guangmo-growth
name=guangmo-runner
account=guangmo-runner
runner_sa=${account}@${project}.iam.gserviceaccount.com

resource_exists() {
  local response attempt
  for attempt in 1 2 3; do
    if response=$(gcloud "$@" 2>&1); then
      return 0
    fi
    case "$response" in
      *"was not found"*|*"does not exist"*|*"NOT_FOUND"*|*"Unknown service account"*|*"not found"*) return 1 ;;
    esac
    echo "Resource lookup failed; retry $attempt/3" >&2
  done
  echo "$response" >&2
  exit 1
}

if ! resource_exists iam service-accounts describe "$runner_sa" --project="$project"; then
  gcloud iam service-accounts create "$account" --project="$project" \
    --display-name='Guangmo Feishu workflow runner (minimal)' --quiet
fi

if ! resource_exists compute firewall-rules describe "$name-iap" --project="$project"; then
  gcloud compute firewall-rules create "$name-iap" --project="$project" \
    --network="$network" --allow=tcp:22 --source-ranges=35.235.240.0/20 \
    --target-tags="$name" --quiet
fi

if ! resource_exists compute instances describe "$name" --project="$project" --zone="$zone"; then
  gcloud compute instances create "$name" --project="$project" --zone="$zone" \
    --machine-type=e2-standard-2 --provisioning-model=STANDARD \
    --image-family=debian-12 --image-project=debian-cloud \
    --boot-disk-size=50GB --boot-disk-type=pd-balanced \
    --network="$network" --subnet="$network" --network-tier=STANDARD \
    --tags="$name" --labels=application=guangmo-runner \
    --service-account="$runner_sa" --scopes=https://www.googleapis.com/auth/logging.write \
    --metadata=enable-oslogin=TRUE,block-project-ssh-keys=TRUE \
    --metadata-from-file=startup-script=deploy/gcp/bootstrap-runner.sh \
    --shielded-secure-boot --quiet
fi

echo "Runner VM ready: $name (zone: $zone, SA: $runner_sa)"
