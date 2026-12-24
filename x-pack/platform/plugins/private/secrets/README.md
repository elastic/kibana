# Secrets

Stores named secrets that Kibana features can reference without exposing their values.

The plugin is off by default (`xpack.secrets.enabled`) while secrets are in development.

It has no HTTP routes and no UI: the consuming feature owns both, together with the permissions. What the server and the browser share, such as types, name rules and errors, lives in `@kbn/secrets`.

## Consumers

Workflows is the only consumer for now. A secret belongs to a space, not to a consumer, so the secrets of a space are all listed together, and what a user may do with them depends on the privileges of the feature whose routes they use.

That does not hold for a second consumer, which could change the secrets of the first. Before one is added, each secret needs an `allowedConsumers` attribute, which every consumer's routes filter on. A model version adds it, with a mapping and a backfill of `workflows` for the existing secrets. Until then, a secret without it belongs to Workflows. Each consumer then keeps its own privilege, so the Workflows privilege never has to move.

Before the plugin is turned on, it must be decided whether secrets can have more than one consumer and, if so, whether a secret can be shared between consumers or each consumer has its own secrets with their own names. The answers decide the shape of that attribute and whether the id of a secret includes the consumer.

## Secret provider settings

A secret provider is an external secret manager, such as AWS Systems Manager Parameter Store. The requests Kibana sends to secret providers follow these settings, which are separate from the ones of connectors (`xpack.actions`). All of them are optional.

| Setting | Default | Description |
| --- | --- | --- |
| `xpack.secrets.providers.proxyUrl` | none | The `http` or `https` URL of the proxy the requests go through. Without it they connect directly. |
| `xpack.secrets.providers.proxyHeaders` | none | The headers sent to the proxy. |
| `xpack.secrets.providers.proxyBypassHosts` | none | The hosts that are reached directly even though a proxy is set. |
| `xpack.secrets.providers.proxyOnlyHosts` | none | The only hosts that are reached through the proxy. |
| `xpack.secrets.providers.ssl.verificationMode` | `full` | How the certificate of a secret provider is verified: `full`, `certificate` (the host name is not checked) or `none`. |
| `xpack.secrets.providers.ssl.proxyVerificationMode` | `full` | How the certificate of the proxy is verified, with the same values. |
| `xpack.secrets.providers.responseTimeout` | `60s` | How long a secret provider has to answer a request. |
| `xpack.secrets.providers.maxResponseContentLength` | `1mb` | The largest response accepted from a secret provider. |

Kibana does not start when `proxyUrl` is not an `http` or `https` URL, or when `proxyBypassHosts` and `proxyOnlyHosts` are both set.

The proxy is taken from these settings only, never from environment variables such as `HTTPS_PROXY`. There is no setting for a custom certificate authority: to trust one, for example the one of a proxy that inspects TLS, start Kibana with the `NODE_EXTRA_CA_CERTS` environment variable.

## Running it locally

Add to `config/kibana.dev.yml`:

```yaml
xpack.secrets.enabled: true
```

Secret values are encrypted, so Kibana also needs `xpack.encryptedSavedObjects.encryptionKey`. When running from source, the encrypted saved objects plugin defaults it to a fixed development key; a distribution build has no default.

Once secrets are stored, keep the plugin enabled. With the plugin disabled, the `secret` type is unknown and the next upgrade stops at the saved object migration until the plugin is enabled again.
