# Empty directories left over from previous versions can break module
# resolution. Must run after the old version's files are removed.
if command -v find >/dev/null; then
    find /usr/share/kibana/node_modules -type d -empty -delete
fi

export KBN_PATH_CONF=${KBN_PATH_CONF:-<%= configDir %>}

if [ ! -f "${KBN_PATH_CONF}"/kibana.keystore ]; then
    /usr/share/kibana/bin/kibana-keystore create
    chown root:<%= group %> "${KBN_PATH_CONF}"/kibana.keystore
    chmod 660 "${KBN_PATH_CONF}"/kibana.keystore
fi
