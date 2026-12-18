Verification mode
:   How the connector checks the TLS certificate that the server presents. Select one of the following values:

    - `full`: Verifies the certificate and that it matches the server's hostname.
    - `certificate`: Verifies the certificate and skips hostname verification.
    - `none`: Skips verification, so the connector connects even if the certificate is invalid.

    If you leave this field empty, the connector uses the {{kib}} setting [`xpack.actions.ssl.verificationMode`](/reference/configuration-reference/alerting-settings.md#action-config-verification-mode), which is `full` by default.
