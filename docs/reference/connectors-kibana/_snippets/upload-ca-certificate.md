{applies_to}`serverless: preview` {applies_to}`stack: preview 9.7+` To provide a CA certificate, upload a `.pem` or `.crt` file in PEM format.

:::{note}
:applies_to: { stack: "preview =9.6" }
If you paste a PEM certificate into the CA certificate field, the field removes the line breaks. The connector then can't use the certificate to verify the server.
:::

Verification mode
:   By default, `full` verifies the server certificate and hostname. Use `certificate` to verify the certificate alone. The `none` option turns off verification, which isn't recommended.

The connector uses the same verification settings in **Agent Builder** and **Workflows**. If verification fails, the connector can't connect to the server.
