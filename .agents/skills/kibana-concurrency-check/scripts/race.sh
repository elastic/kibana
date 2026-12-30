#!/usr/bin/env bash
# A scenario defines INDEX, setup, round_init R, fire R K, check R, and optional cleanup.
# check reads $ROUND_OUT and prints exactly one verdict: RESULT: OK or RESULT: FAIL (...).
set +x
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: race.sh SCENARIO.sh [--mode untouched|default|5s|30s] [--rounds N] [--parallel N] [--delay SECONDS] [--log FILE]'
}

die() {
  printf '%s\n' "$*" >&2
  exit 2
}

if [[ ${1:-} == --help ]]; then usage; exit 0; fi
if (( $# == 0 )); then usage >&2; exit 2; fi
SCENARIO=$1
if [[ $SCENARIO != /* ]]; then SCENARIO=./$SCENARIO; fi
shift
MODE=untouched ROUNDS=3 PARALLEL=2 DELAY=0 LOG=""
while (( $# > 0 )); do
  (( $# >= 2 )) || die 'Each option requires a value.'
  case "$1" in
    --mode) MODE=$2 ;;
    --rounds) ROUNDS=$2 ;;
    --parallel) PARALLEL=$2 ;;
    --delay) DELAY=$2 ;;
    --log) LOG=$2 ;;
    *) die 'Unknown option. See --help.' ;;
  esac
  shift 2
done
case "$MODE" in
  untouched|default|5s|30s) ;;
  *) die 'Expected --mode untouched, default, 5s, or 30s.' ;;
esac
[[ $ROUNDS =~ ^[1-9][0-9]*$ && $PARALLEL =~ ^[1-9][0-9]*$ ]] ||
  die 'Rounds and parallel must be positive integers.'
[[ $DELAY =~ ^[0-9]+([.][0-9]+)?$ && ${SETTLE_SECONDS:-10} =~ ^[0-9]+([.][0-9]+)?$ ]] ||
  die 'Delay and SETTLE_SECONDS must be nonnegative numbers.'
[[ -f $SCENARIO && -r $SCENARIO ]] || die 'The scenario must be a readable file.'

KIBANA_URL=${KIBANA_URL:-http://localhost:5601}
KIBANA_AUTH=${KIBANA_AUTH:-elastic:changeme}
ES_URL=${ES_URL:-http://localhost:9200}
ES_AUTH=${ES_AUTH:-$KIBANA_AUTH}

run() {
  # shellcheck source=scripts/lib.sh
  source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

  if [[ $MODE != untouched ]]; then
    local loopback='^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(/|$)'
    [[ ${ALLOW_REFRESH_CHANGE:-0} == 1 && $KIBANA_URL =~ $loopback && $ES_URL =~ $loopback ]] ||
      die 'Refresh changes require a local test stack and ALLOW_REFRESH_CHANGE=1.'
    if ! es GET / | jq -e '.version.build_flavor == "default"' >/dev/null; then
      die 'Refresh changes require a stateful Elasticsearch node.'
    fi
  fi

  round_init() { :; }
  # The caller supplies a trusted scenario at runtime.
  # shellcheck source=/dev/null
  source "$SCENARIO"
  : "${INDEX:?The scenario must set INDEX.}"
  local scenario_name=${SCENARIO##*/} info
  printf '== %s mode=%s rounds=%s parallel=%s delay=%ss at %s\n' \
    "$scenario_name" "$MODE" "$ROUNDS" "$PARALLEL" "$DELAY" "$(date -u +%FT%TZ)"
  info=$(kbn_expect 200 GET /api/status '' '' |
    jq -ce '.version | {version: .number, hash: .build_hash, flavor: .build_flavor} | select(.version and .hash)') ||
    die 'Could not read the Kibana version and build hash from /api/status.'
  printf '== kibana: %s\n' "$info"

  RUN_DIR=$(mktemp -d)
  RUN_ID=cc-$(date +%s)-$(tr '[:upper:]' '[:lower:]' <<<"${RUN_DIR: -6}")
  export RUN_ID
  trap finish EXIT
  setup
  apply_mode "$INDEX"

  local fails=0 round request_number pid result verdict request_failed
  local pids=()
  for (( round=1; round<=ROUNDS; round++ )); do
    printf '\n-- round %s\n' "$round"
    round_init "$round"
    ROUND_OUT=$RUN_DIR/round
    export ROUND_OUT
    : > "$ROUND_OUT"
    pids=()
    for (( request_number=1; request_number<=PARALLEL; request_number++ )); do
      (
        if (( request_number > 1 )) && [[ $DELAY != 0 ]]; then sleep "$DELAY"; fi
        start=$(ts)
        response=$(fire "$round" "$request_number") || die "Request $request_number could not run."
        printf '  #%s start=%s end=%s %s\n' "$request_number" "$start" "$(ts)" "$response"
      ) > "$RUN_DIR/request-$request_number" &
      pids+=("$!")
    done
    request_failed=0
    for pid in "${pids[@]}"; do
      if ! wait "$pid"; then request_failed=1; fi
    done
    for (( request_number=1; request_number<=PARALLEL; request_number++ )); do
      cat "$RUN_DIR/request-$request_number" >> "$ROUND_OUT"
    done
    cat "$ROUND_OUT"
    if (( request_failed )); then die 'A request could not run.'; fi

    result=$(check "$round") || die 'Could not check the final state.'
    printf '  %s\n' "${result//$'\n'/$'\n  '}"
    verdict=$(sed -n '/^RESULT: /p' <<<"$result")
    case "$verdict" in
      *$'\n'*) die 'check must print a single verdict.' ;;
      'RESULT: OK') ;;
      'RESULT: FAIL ('*')') fails=$((fails+1)) ;;
      *) die 'check must print one RESULT: OK or RESULT: FAIL (...) line.' ;;
    esac
  done

  show_refresh "$INDEX"
  printf '\n== SUMMARY %s mode=%s delay=%ss: %s/%s rounds failed\n' \
    "$scenario_name" "$MODE" "$DELAY" "$fails" "$ROUNDS"
  if (( fails > 0 )); then return 1; fi
}

finish() {
  local status=$?
  if declare -F cleanup >/dev/null && ! cleanup; then
    printf '%s\n' 'Scenario cleanup failed.' >&2
    status=2
  fi
  rm -rf -- "$RUN_DIR"
  exit "$status"
}

redact() {
  PW1="${KIBANA_AUTH#*:}" PW2="${ES_AUTH#*:}" perl -pe '
    BEGIN {
      @passwords = sort { length($b) <=> length($a) } grep { length } @ENV{qw(PW1 PW2)};
      $pattern = join "|", map { quotemeta } @passwords;
    }
    s/(?:$pattern)/[REDACTED]/g if length $pattern;
  '
}

if [[ -n $LOG ]]; then
  run 2>&1 | redact | tee -- "$LOG"
else
  run 2>&1 | redact
fi
