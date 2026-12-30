# RPMs built before https://github.com/elastic/kibana/issues/310421 did not own their directories,
# so upgrades left behind empty directories for files that were removed. Stale directories under
# node_modules can break Node's module resolution, so remove empty directories in the shipped code
# trees that the installed package does not own. Directories owned by the package, plugins, config,
# data and logs are never touched, and failures must not fail the transaction.
remove_unowned_empty_dirs() {
  command -v rpm >/dev/null 2>&1 || return 0
  owned_paths=$(mktemp) || return 0
  if rpm -ql kibana > "$owned_paths" 2>/dev/null && [ -s "$owned_paths" ]; then
    for dir in node_modules node src x-pack packages built_assets optimize webpackShims; do
      [ -d "/usr/share/kibana/$dir" ] || continue
      # -depth lists children before parents, so parents emptied by an earlier rmdir are removed too
      find "/usr/share/kibana/$dir" -depth -type d -print 2>/dev/null \
        | awk 'NR == FNR { owned[$0] = 1; next } !($0 in owned)' "$owned_paths" - \
        | xargs -r -d '\n' rmdir --ignore-fail-on-non-empty 2>/dev/null
    done
  fi
  rm -f "$owned_paths"
  return 0
}

remove_unowned_empty_dirs || true

export KBN_PATH_CONF=${KBN_PATH_CONF:-<%= configDir %>}

if [ ! -f "${KBN_PATH_CONF}"/kibana.keystore ]; then
    /usr/share/kibana/bin/kibana-keystore create
    chown root:<%= group %> "${KBN_PATH_CONF}"/kibana.keystore
    chmod 660 "${KBN_PATH_CONF}"/kibana.keystore
fi
