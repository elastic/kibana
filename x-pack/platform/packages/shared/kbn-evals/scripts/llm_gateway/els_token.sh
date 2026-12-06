#!/usr/bin/env bash

# Prints an LLM Gateway (Agent Router) access token for the signed-in user.
#
# People sign in to the gateway with Okta through the `els` CLI, which prints a short-lived token
# (about an hour). `els` reuses a cached login, and opens the browser for Okta sign-in when there is
# none. Messages go to stderr so stdout is only the token.
#
# Usage: TOKEN="$(x-pack/platform/packages/shared/kbn-evals/scripts/llm_gateway/els_token.sh)"
#
# Environment:
#   LLM_GATEWAY_ELS_ENV  `els` environment: prod (default), test (UAT) or dev. Keep it in step with
#                        the config's llmGateway.baseUrl: a token from one environment is refused by the others.

set -euo pipefail

ELS_ENV="${LLM_GATEWAY_ELS_ENV:-prod}"

if ! command -v els >/dev/null 2>&1; then
  cat >&2 <<'EOF'
The `els` CLI is not installed. It signs you in to the LLM Gateway with Okta.
Get access and install it by following: https://backstage.idea.elastichosting.ai/docs/default/component/llm-gateway/manual/#get-started
Then run this again, or set LLM_GATEWAY_TOKEN to a token from `els auth login --env prod`.
EOF
  exit 1
fi

echo "Getting an LLM Gateway token with: els auth login --env ${ELS_ENV}" >&2
TOKEN="$(els auth login --env "$ELS_ENV")"
TOKEN="${TOKEN//[$'\r\n\t ']/}"

if [[ -z "$TOKEN" ]]; then
  echo "els returned no token. Run: els auth login --env ${ELS_ENV}" >&2
  exit 1
fi

printf '%s\n' "$TOKEN"
