#!/usr/bin/env bash
# Shared helpers sourced by race.sh.

ts() { date -u +%H:%M:%S.%3N; }

# kbn METHOD PATH [BODY] [API_VERSION] prints "<status> <body>" on one line.
kbn() {
  local method=$1 path=$2 body=${3:-} version=${4-2023-10-31}
  local args=(--silent --show-error --max-time 120 --user "$KIBANA_AUTH" --request "$method"
    --header 'kbn-xsrf: concurrency-check' --header 'Content-Type: application/json'
    --header 'x-elastic-internal-origin: kibana' --write-out $'\n%{http_code}')
  case "$path" in
    /api/status|/api/spaces/space|/api/spaces/space/*|/api/streams/_enable|/s/*) ;;
    *) if [[ -n ${SPACE:-} ]]; then path="/s/$SPACE$path"; fi ;;
  esac
  if [[ -n $version ]]; then args+=(--header "elastic-api-version: $version"); fi
  if [[ -n $body ]]; then args+=(--data "$body"); fi

  local response
  response=$(curl -q "${args[@]}" "${KIBANA_URL%/}$path") || return 2
  body=${response%$'\n'*}
  printf '%s %s\n' "${response##*$'\n'}" "${body//$'\n'/}"
}

kbn_status() { printf '%s\n' "${1%% *}"; }
kbn_body() { printf '%s\n' "${1#* }"; }

# kbn_expect STATUS_PATTERN METHOD PATH [BODY] [API_VERSION] prints the body.
kbn_expect() {
  local expected=$1 response status
  shift
  response=$(kbn "$@") || return 2
  status=$(kbn_status "$response")
  if [[ ! $status =~ ^($expected)$ ]]; then
    printf '%s %s -> %s\n' "$1" "$2" "$response" >&2
    return 2
  fi
  kbn_body "$response"
}

# request METHOD PATH [BODY] [API_VERSION] gives fire a consistent status line.
request() {
  local response status
  response=$(kbn "$@") || return 2
  status=$(kbn_status "$response")
  if [[ $status == 2?? ]]; then response=$status; fi
  printf '%s %s -> %s\n' "$1" "$2" "$response"
}

count_status() {
  grep -Ec -- " -> ($1)( |$)" "$ROUND_OUT" || true
}

# es METHOD PATH [BODY] prints the Elasticsearch response as JSON.
es() {
  local args=(--silent --show-error --max-time 120 --user "$ES_AUTH"
    --header 'Content-Type: application/json' --request "$1")
  if [[ -n ${3:-} ]]; then args+=(--data "$3"); fi
  curl -q "${args[@]}" "${ES_URL%/}$2"
}

# System indices may require a test-only role with allow_restricted_indices.
es_get() { es GET "/$1/_doc/$2?realtime=true"; }

show_refresh() {
  printf '%s\n' "--- refresh_interval for $1 at $(date -u +%FT%TZ) ---"
  es GET "/$1/_settings?include_defaults=true&filter_path=*.settings.index.refresh_interval,*.defaults.index.refresh_interval"
  printf '\n'
}

apply_mode() {
  local index=$1 value response
  if [[ $MODE != untouched ]]; then
    case "$MODE" in
      default) value=null ;;
      *) value="\"$MODE\"" ;;
    esac
    response=$(es PUT "/$index/_settings" "{\"index\":{\"refresh_interval\":$value}}") || return 2
    printf 'PUT /%s/_settings refresh_interval=%s -> %s\n' "$index" "$value" "$response"
    jq -e '.acknowledged == true' <<<"$response" >/dev/null || return 2
  fi
  show_refresh "$index"
}

settle() {
  if [[ $MODE == untouched ]]; then
    sleep "${SETTLE_SECONDS:-10}"
  else
    es POST "/$1/_refresh" | jq -e '._shards.failed == 0' >/dev/null
  fi
}
