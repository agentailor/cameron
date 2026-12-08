#!/usr/bin/env bash
# Runs a command with secrets from Google Secret Manager in its environment, and only there: no
# file on disk holds them. Each pair in CAMERON_SECRETS maps a variable to a secret's name:
#
#   CAMERON_SECRETS="POSTGRES_PROD_PASSWORD=cameron-db-password CAMERON_SECRET_KEY=cameron-secret-key"
#   scripts/gcp/with-secrets.sh docker compose -f compose.yaml -f compose.cloudsql.yaml --profile full up -d
#
# CAMERON_SECRETS itself holds names, not values, so it can live in .env. Reads the latest version
# of each secret with the gcloud CLI, as the VM's service account. See docs/DEPLOYING_GCP.md.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <command> [args...]" >&2
  exit 2
fi

if [ -z "${CAMERON_SECRETS:-}" ] && [ -f .env ]; then
  CAMERON_SECRETS="$(sed -n 's/^CAMERON_SECRETS=//p' .env | tail -n 1 | tr -d '"'"'"'')"
fi
if [ -z "${CAMERON_SECRETS:-}" ]; then
  echo "CAMERON_SECRETS is not set: nothing to read from Secret Manager." >&2
  exit 1
fi

for pair in $CAMERON_SECRETS; do
  name="${pair%%=*}"
  secret="${pair#*=}"
  if [ -z "$name" ] || [ -z "$secret" ] || [ "$name" = "$pair" ]; then
    echo "Not a VARIABLE=secret-name pair: $pair" >&2
    exit 1
  fi
  if ! value="$(gcloud secrets versions access latest --secret="$secret" --quiet 2>/dev/null)"; then
    echo "Could not read secret $secret for $name (does it exist, and may this account read it?)" >&2
    exit 1
  fi
  export "$name=$value"
done

exec "$@"
