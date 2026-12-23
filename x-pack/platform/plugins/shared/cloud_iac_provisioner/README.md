# Cloud IaC Provisioner

Client for the Cloud IaC Provisioner, the Elastic Cloud service that renders the infrastructure
templates a user deploys to grant Elastic access to a cloud account. Any plugin that needs a
rendered template calls this plugin instead of carrying its own client.

## Configuration

| Key | Description |
| --- | --- |
| `xpack.cloudIacProvisioner.url` | Base URL of the service. Without it the plugin reports itself as not configured. |
| `xpack.cloudIacProvisioner.tls.certificate` | Client certificate for mTLS, a file path. Set together with `tls.key`. |
| `xpack.cloudIacProvisioner.tls.key` | Client key for mTLS, a file path. |
| `xpack.cloudIacProvisioner.tls.ca` | Certificate authority that signed the service certificate, a file path. Unset keeps the Node.js default roots. |

The server certificate is always verified. The TLS files are read on every request, so a rotated
certificate is used by the next render, and a file that cannot be read fails that render rather than
Kibana startup.

## Contract

The `setup` and `start` contracts expose `isConfigured()`. The `start` contract also exposes
`renderTemplate(request)`, which calls `POST /api/v1/render` and resolves with the rendered
artifact. It rejects with `IacProvisionerConfigError` when the URL is not set,
`IacProvisionerRequestError` when the service rejects the request (4xx) and
`IacProvisionerUnavailableError` when the service cannot be reached, answers 5xx or returns an
unexpected body.

Whether a feature may call the service is the caller's decision. Fleet, for example, checks its own
feature flag before rendering.
