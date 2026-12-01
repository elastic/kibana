# Rstest benchmark: `measure <mode> <run> <command...>` runs the command with its output in
# $OUT/<mode>_<run>.{out,err}, and appends its wall and CPU time (all child processes) and the peak
# RSS of its process tree to $OUT/times.txt. Sourced by run_config.sh and run_group.sh.
MEASURE_DIR=$(dirname "${BASH_SOURCE[0]}")

measure() {
  local mode=$1 run=$2
  shift 2
  local base=$OUT/${mode}_$run
  local load
  load=$(node -p "require('os').loadavg()[1].toFixed(2)")
  # bash's `time` includes every waited-for descendant, on Linux and macOS alike.
  bash -c 'TIMEFORMAT="%R %U %S"; { time "${@:2}" > "$1.out" 2> "$1.err"; } 2> "$1.time"' _ "$base" "$@" &
  local pid=$!
  node "$MEASURE_DIR/rss_sampler.js" "$pid" > "$base.rss" &
  local sampler=$!
  local code=0
  wait "$pid" || code=$?
  wait "$sampler"
  local real user sys tree proc
  read -r real user sys < "$base.time"
  read -r tree proc < "$base.rss"
  echo "$mode $run exit=$code real/user/sys=$real $user $sys peakRssMB=$tree maxProcRssMB=$proc load=$load" | tee -a "$OUT/times.txt"
}
