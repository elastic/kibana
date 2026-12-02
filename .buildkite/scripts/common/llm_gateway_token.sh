#!/usr/bin/env bash

# Gets a token for the LLM Gateway (Agent Router) from the Buildkite identity of this build.

llm_gateway_config() {
  if [[ -n "${KBN_EVALS_CONFIG_B64:-}" ]]; then
    printf '%s' "$KBN_EVALS_CONFIG_B64" | base64 -d 2>/dev/null | jq -r --arg key "$1" '.llmGateway[$key] // empty' 2>/dev/null || true
  fi
}

# The gateway URL: `llmGateway.baseUrl` in the vault config.
llm_gateway_base_url() {
  llm_gateway_config baseUrl
}

# The token audience is the gateway URL without a path (no `/v1`).
llm_gateway_audience() {
  printf '%s' "$1" | sed -E 's#^(https?://[^/]+).*#\1#'
}

llm_gateway_redact() {
  printf '%s' "$1" | buildkite-agent redactor add >/dev/null 2>&1 || true
}

# POSTs to $1 and writes the response body to $2; the other arguments go to curl. Returns 0 on a 2xx
# status, otherwise prints what the server said (never the request, which holds secrets) to stderr.
llm_gateway_post() {
  local url="$1" out="$2" status
  shift 2

  if ! status="$(curl -sS --max-time 30 --retry 3 --retry-delay 2 -o "$out" -w '%{http_code}' -X POST "$@" "$url")"; then
    echo "The request to ${url} failed." >&2
    return 1
  fi

  if [[ "$status" != 2* ]]; then
    local reason
    reason="$(jq -r 'if (.error | type) == "object" then .error.message else (.error_description // .error // "") end' "$out" 2>/dev/null || true)"
    echo "HTTP ${status} from ${url}: ${reason}" >&2
    return 1
  fi
}

# $1: private temporary directory, $2: gateway token audience, $3: Workload Identity Federation
# provider, $4: service account.
llm_gateway_mint() {
  local dir="$1" audience="$2" provider="$3" service_account="$4" oidc access token

  if ! oidc="$(buildkite-agent oidc request-token --audience "$provider" --lifetime 300)"; then
    echo "Could not get a Buildkite OIDC token for this build." >&2
    return 1
  fi
  llm_gateway_redact "$oidc"

  # 2. Exchange the Buildkite token for a Google access token.
  printf '%s' "$oidc" | jq -rR --arg audience "$provider" '
    . as $token |
    ["grant_type=" + ("urn:ietf:params:oauth:grant-type:token-exchange" | @uri),
     "audience=" + ($audience | @uri),
     "scope=" + ("https://www.googleapis.com/auth/cloud-platform" | @uri),
     "requested_token_type=" + ("urn:ietf:params:oauth:token-type:access_token" | @uri),
     "subject_token_type=" + ("urn:ietf:params:oauth:token-type:jwt" | @uri),
     "subject_token=" + ($token | @uri)] | join("&")' >"$dir/sts-body"

  if ! llm_gateway_post "https://sts.googleapis.com/v1/token" "$dir/sts-out" --data-binary "@$dir/sts-body"; then
    echo "Google rejected the Buildkite identity. Is this build one of the kibana-evals pipelines?" >&2
    return 1
  fi
  access="$(jq -r '.access_token // empty' "$dir/sts-out")"
  if [[ -z "$access" ]]; then
    echo "Google returned no access token." >&2
    return 1
  fi
  llm_gateway_redact "$access"

  # 3. Impersonate the service account to get an ID token for the gateway.
  printf 'Authorization: Bearer %s\n' "$access" >"$dir/iam-header"
  if ! llm_gateway_post \
    "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${service_account}:generateIdToken" \
    "$dir/iam-out" \
    -H "@$dir/iam-header" -H 'Content-Type: application/json' \
    --data "$(jq -nc --arg audience "$audience" '{audience: $audience, includeEmail: true}')"; then
    echo "Could not get a token for ${service_account}. If it is new, it may not be applied or allowlisted on the gateway yet: https://github.com/elastic/centralized-it-infra/issues/1922" >&2
    return 1
  fi
  token="$(jq -r '.token // empty' "$dir/iam-out")"
  if [[ -z "$token" ]]; then
    echo "Google returned no token for ${service_account}." >&2
    return 1
  fi
  llm_gateway_redact "$token"

  export LLM_GATEWAY_TOKEN="$token"
  echo "Got an LLM Gateway token for ${service_account} (valid for about an hour)."
}

export_llm_gateway_token() {
  if [[ -n "${LLM_GATEWAY_TOKEN:-}" ]]; then
    return 0
  fi

  local tool
  for tool in buildkite-agent curl jq; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "Cannot get an LLM Gateway token: ${tool} is not available." >&2
      return 1
    fi
  done

  local base_url provider service_account
  base_url="$(llm_gateway_base_url)"
  if [[ -z "$base_url" ]]; then
    echo "Cannot get an LLM Gateway token: set llmGateway.baseUrl in the vault config." >&2
    return 1
  fi
  provider="$(llm_gateway_config workloadIdentityProvider)"
  service_account="$(llm_gateway_config serviceAccount)"
  if [[ -z "$provider" || -z "$service_account" ]]; then
    echo "Cannot get an LLM Gateway token: set llmGateway.workloadIdentityProvider and llmGateway.serviceAccount in the vault config." >&2
    return 1
  fi

  local dir rc=0
  if ! dir="$(mktemp -d)" || [[ -z "$dir" ]]; then
    echo "Cannot get an LLM Gateway token: could not create a private temporary directory." >&2
    return 1
  fi
  chmod 700 "$dir"
  llm_gateway_mint "$dir" "$(llm_gateway_audience "$base_url")" "$provider" "$service_account" || rc=$?
  rm -rf "$dir"
  return "$rc"
}
