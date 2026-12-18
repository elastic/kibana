How you provide the certificate depends on your version:

- {applies_to}`serverless: preview` {applies_to}`stack: preview 9.7+` Upload a `.pem` or `.crt` file in PEM format.
- {applies_to}`stack: preview =9.6` Leave the field empty. The field removes the line breaks from a pasted PEM certificate, so the connector can't use the certificate to verify the server. Ask your {{kib}} administrator to configure [`xpack.actions.customHostSettings`](/reference/configuration-reference/alerting-settings.md#xpack-actions-customhostsettings) in `kibana.yml` for the connector's server. In the entry for that server, set `ssl.certificateAuthoritiesData` to the PEM certificate, including the line breaks.
