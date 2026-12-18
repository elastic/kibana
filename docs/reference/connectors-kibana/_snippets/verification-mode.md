Verification mode
:   By default, `full` verifies the server certificate and hostname. Use `certificate` to verify the certificate alone. Avoid `none` because it turns off certificate verification.

    The connector uses the same verification settings in **Agent Builder** and **Workflows**. If verification fails, the connector can't connect to the server.
