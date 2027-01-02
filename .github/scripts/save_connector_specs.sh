#!/usr/bin/env bash
set -euo pipefail

# Saves the vendor specs of the update-connector-fixer's connector that only a credential can fetch,
# so its agent can work from them without ever holding the credential. It runs on the host, before
# the sandboxed agent starts, and reads the credentials from Vault only if the connector's manifest
# has `authenticated` sources.
#
# The credentials stay in this process and its one child: nothing here may write one to $GITHUB_ENV or
# $GITHUB_OUTPUT, as the sandbox gets the job's environment, or to an argument, a file or the log.
#
# Any failure only leaves a spec out. The agent's drift check then reports that source as unreachable,
# and why, while the connector's other sources still work.
#
# Usage: save_connector_specs.sh <connector id> <directory>
# Needs VAULT_ADDR, VAULT_ROLE and VAULT_PATH, and `id-token: write`.

connector="$1"
specs_dir="$2"
work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

# Always there, so the agent can pass it whether or not the connector has authenticated sources
mkdir -p "$specs_dir"

# Kibana's scripts don't need the OIDC token this job can request
run_check() {
  env -u ACTIONS_ID_TOKEN_REQUEST_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_URL \
    node scripts/connector_vendor_api --connector "$connector" "$@"
}

if ! run_check --secrets --report "$work_dir/secrets.txt"; then
  echo "::warning::Couldn't list the credentials $connector needs, so its authenticated specs aren't saved"
  exit 0
fi
if [[ ! -s "$work_dir/secrets.txt" ]]; then
  echo "$connector has no authenticated sources, so there is nothing to save"
  exit 0
fi

# Prints the fields of VAULT_PATH as JSON. Curl reads the tokens from stdin, as arguments are visible
# to every process on the runner.
read_vault() {
  local jwt token
  jwt="$(printf 'header = "Authorization: Bearer %s"' "$ACTIONS_ID_TOKEN_REQUEST_TOKEN" |
    curl -fsS --retry 3 --max-time 15 -K - "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=vault" | jq -er '.value')" || return 1
  token="$(printf '%s' "$jwt" | jq -Rc --arg role "$VAULT_ROLE" '{jwt: ., role: $role}' |
    curl -fsS --retry 3 --max-time 15 --data @- "$VAULT_ADDR/v1/auth/github-oidc/login" | jq -er '.auth.client_token')" || return 1
  printf 'header = "X-Vault-Token: %s"' "$token" |
    curl -fsS --retry 3 --max-time 15 -K - "$VAULT_ADDR/v1/$VAULT_PATH" | jq -ec '.data'
}

if ! fields="$(read_vault)"; then
  echo "::warning::Couldn't read the spec credentials from Vault as $VAULT_ROLE"
  fields='{}'
fi

while IFS= read -r secret; do
  value="$(jq -r --arg name "$secret" '.[$name] // empty' <<< "$fields")"
  if [[ -z "$value" ]]; then
    echo "No value for $secret in Vault"
    continue
  fi
  while IFS= read -r line; do
    [[ -z "$line" ]] || echo "::add-mask::$line"
  done <<< "$value"
  export "CONNECTOR_VENDOR_API_SECRET_$(tr '[:lower:]' '[:upper:]' <<< "$secret")=$value"
done < "$work_dir/secrets.txt"
unset fields value

if ! run_check --drift --save-specs "$specs_dir" --report "$work_dir/drift.json"; then
  echo "::warning::The drift check that saves the authenticated specs of $connector failed"
fi
echo "Saved $(find "$specs_dir" -name '*.json' | wc -l | tr -d ' ') response(s) of authenticated sources"
