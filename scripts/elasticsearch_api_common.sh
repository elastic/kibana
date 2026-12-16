#!/usr/bin/env bash
# Shared Elasticsearch API utilities for the local cluster Kibana is connected to.
# Source this file from bash to get auto-detected ES_URL, ES_AUTH, and an es_curl wrapper.
#
# Usage:
#   bash <<'EOF'
#   source "$(git rev-parse --show-toplevel)/scripts/elasticsearch_api_common.sh"
#   es_curl "$ES_URL/"
#   EOF
#
# Authenticates as the superuser you log into Kibana as (elastic, or
# elastic_serverless on a serverless cluster), not as kibana_system.
# Override with ES_URL and/or ES_AUTH before sourcing.

# Allow callers to override before sourcing
ES_URL="${ES_URL:-}"
ES_AUTH="${ES_AUTH:-}"

# Candidates to try. elasticsearch.hosts from Kibana config is prepended when set.
_URLS=("http://localhost:9200" "https://localhost:9200")
_AUTHS=("elastic:changeme" "elastic_serverless:changeme")

# Strip one layer of matching single or double quotes.
_strip_quotes() {
  local value="$1"
  value="${value#\"}"
  value="${value%\"}"
  value="${value#\'}"
  value="${value%\'}"
  printf '%s' "$value"
}

# First uncommented elasticsearch.hosts entry in a Kibana config file.
# Kibana's own elasticsearch.username is kibana_system; that account is not read here.
_es_host_from_file() {
  local file="$1"
  local raw
  raw="$(awk '
    /^[[:space:]]*#/ { next }
    /^elasticsearch\.hosts:[[:space:]]*\[/ {
      line = $0
      sub(/^[^[]*\[/, "", line)
      sub(/\].*$/, "", line)
      split(line, parts, ",")
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", parts[1])
      if (parts[1] != "") print parts[1]
      exit
    }
    /^elasticsearch\.hosts:[[:space:]]*https?:\/\// {
      line = $0
      sub(/^elasticsearch\.hosts:[[:space:]]*/, "", line)
      sub(/[[:space:]]+#.*$/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      if (line != "") print line
      exit
    }
    /^elasticsearch\.hosts:[[:space:]]*$/ { in_list = 1; next }
    in_list && /^[[:space:]]*-[[:space:]]*/ {
      sub(/^[[:space:]]*-[[:space:]]*/, "")
      sub(/[[:space:]]+#.*$/, "")
      gsub(/^[[:space:]]+|[[:space:]]+$/, "")
      if ($0 != "") print
      exit
    }
    in_list && /^[^[:space:]#]/ { exit }
  ' "$file")"
  _strip_quotes "$raw"
}

# Kibana loads kibana.yml, then kibana.dev.yml overrides it. Prefer the dev file.
_configured_es_url() {
  local root file url
  root="$(git rev-parse --show-toplevel 2>/dev/null)" || return 0
  for file in "$root/config/kibana.dev.yml" "$root/config/kibana.yml"; do
    [[ -f "$file" ]] || continue
    url="$(_es_host_from_file "$file")"
    if [[ -n "$url" ]]; then
      printf '%s' "${url%/}"
      return 0
    fi
  done
}

_build_url_candidates() {
  local configured url seen
  local -a defaults
  _URLS=()
  configured="$(_configured_es_url)"
  defaults=("http://localhost:9200" "https://localhost:9200")
  seen=" "
  if [[ -n "$configured" ]]; then
    _URLS+=("$configured")
    seen+=" $configured "
  fi
  for url in "${defaults[@]}"; do
    if [[ "$seen" != *" $url "* ]]; then
      _URLS+=("$url")
      seen+=" $url "
    fi
  done
}

_try_es() {
  local url="$1"
  local auth="$2"
  local tls_flag="" http_code

  if [[ "$url" == https://* ]]; then
    tls_flag="-k"
  fi

  http_code="$(curl -s -o /dev/null -w "%{http_code}" $tls_flag --connect-timeout 2 --max-time 5 \
    "$url" 2>/dev/null)" || http_code="000"
  if [[ "$http_code" == "000" ]]; then
    return 1
  fi

  # 200 means the credentials were accepted. 401 is a wrong password.
  http_code="$(curl -s -o /dev/null -w "%{http_code}" $tls_flag --connect-timeout 2 --max-time 5 \
    -u "$auth" "$url" 2>/dev/null)" || http_code="000"
  [[ "$http_code" == "200" ]]
}

detect_elasticsearch() {
  local url auth
  _build_url_candidates

  if [[ -n "$ES_URL" && -n "$ES_AUTH" ]]; then
    ES_URL="${ES_URL%/}"
    if _try_es "$ES_URL" "$ES_AUTH"; then
      return 0
    fi
    echo "Warning: Provided ES_URL=$ES_URL did not accept ES_AUTH. Falling back to auto-detection." >&2
    ES_URL=""
    ES_AUTH=""
  fi

  if [[ -n "$ES_URL" ]]; then
    ES_URL="${ES_URL%/}"
    for auth in "${_AUTHS[@]}"; do
      if _try_es "$ES_URL" "$auth"; then
        ES_AUTH="$auth"
        echo "Detected Elasticsearch at $ES_URL (auth: ${auth%%:*})" >&2
        return 0
      fi
    done
    echo "Error: Elasticsearch at $ES_URL did not accept any known credentials." >&2
    return 1
  fi

  for url in "${_URLS[@]}"; do
    for auth in "${_AUTHS[@]}"; do
      if _try_es "$url" "$auth"; then
        ES_URL="$url"
        ES_AUTH="$auth"
        echo "Detected Elasticsearch at $ES_URL (auth: ${auth%%:*})" >&2
        return 0
      fi
    done
  done

  echo "Error: Could not detect a running Elasticsearch cluster." >&2
  echo "Tried: ${_URLS[*]} with auth users: elastic, elastic_serverless" >&2
  echo "Start the cluster Kibana uses, or set ES_URL and ES_AUTH." >&2
  return 1
}

# curl with the detected superuser, JSON content type, and TLS verification
# disabled for https (local clusters use a self-signed certificate).
es_curl() {
  local tls_flag=""
  if [[ "$ES_URL" == https://* ]]; then
    tls_flag="-k"
  fi

  curl -sS $tls_flag \
    -u "$ES_AUTH" \
    -H "Content-Type: application/json" \
    "$@"
}

detect_elasticsearch
