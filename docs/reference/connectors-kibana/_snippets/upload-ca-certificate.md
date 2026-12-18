{applies_to}`serverless: preview` {applies_to}`stack: preview 9.7+` To provide a CA certificate, upload a `.pem` or `.crt` file in PEM format.

:::{note}
:applies_to: { stack: "preview =9.6" }
The CA certificate field removes line breaks from pasted PEM certificates, so the connector can't use them to verify the server. Leave the field empty. Ask your {{kib}} administrator to configure [`xpack.actions.customHostSettings`](/reference/configuration-reference/alerting-settings.md#xpack-actions-customhostsettings) in `kibana.yml` for the connector's server. In the entry for that server, set `ssl.certificateAuthoritiesData` to the PEM certificate, including the line breaks.
:::
