{applies_to}`serverless: preview` {applies_to}`stack: preview 9.7+` To provide a CA certificate, upload a `.pem` or `.crt` file in PEM format.

:::{note}
:applies_to: { stack: "preview =9.6" }
If you paste a PEM certificate into the CA certificate field, the field removes the line breaks. The connector then can't use the certificate to verify the server.
:::
