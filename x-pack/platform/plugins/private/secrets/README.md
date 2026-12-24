# Secrets

Stores named secrets that Kibana features can reference without exposing their values.

The plugin is off by default (`xpack.secrets.enabled`) while secrets are in development.

It has no HTTP routes and no UI: the consuming feature owns both, together with the permissions. What the server and the browser share, such as types, name rules and errors, lives in `@kbn/secrets`.

## Consumers

Workflows is the only consumer for now. A secret belongs to a space, not to a consumer, so the secrets of a space are all listed together, and what a user may do with them depends on the privileges of the feature whose routes they use.

That does not hold for a second consumer, which could change the secrets of the first. Before one is added, each secret needs an `allowedConsumers` attribute, which every consumer's routes filter on. A model version adds it, with a mapping and a backfill of `workflows` for the existing secrets. Until then, a secret without it belongs to Workflows. Each consumer then keeps its own privilege, so the Workflows privilege never has to move.

Before the plugin is turned on, it must be decided whether secrets can have more than one consumer and, if so, whether a secret can be shared between consumers or each consumer has its own secrets with their own names. The answers decide the shape of that attribute and whether the id of a secret includes the consumer.

## Secret provider settings

A secret provider is an external secret manager, such as AWS Systems Manager Parameter Store. The plugin has no network settings of its own: the requests Kibana sends to secret providers follow the ones of connectors (`xpack.actions`), so that an operator sets them in one place:

- `allowedHosts`: a request to a host that is not allowed is not sent, and the test of the provider reports the setting that refuses it.
- `proxyUrl`, `proxyHeaders`, `proxyBypassHosts` and `proxyOnlyHosts`.
- `ssl.verificationMode` and `ssl.proxyVerificationMode`.
- `customHostSettings`: the TLS settings of single hosts, such as a certificate authority.
- `responseTimeout` and `maxResponseContentLength`.

The connectors plugin shares them at setup with `setProviderNetworkSettings` of the setup contract. The secrets plugin does not depend on the connectors plugin. When that plugin is disabled, the requests connect directly to any host, with the certificate of the secret provider fully verified, a response timeout of 60 seconds and a response size limit of 1 MB.

The proxy is taken from these settings only, never from environment variables such as `HTTPS_PROXY`.

## Running it locally

Add to `config/kibana.dev.yml`:

```yaml
xpack.secrets.enabled: true
```

Secret values are encrypted, so Kibana also needs `xpack.encryptedSavedObjects.encryptionKey`. When running from source, the encrypted saved objects plugin defaults it to a fixed development key; a distribution build has no default.

Once secrets are stored, keep the plugin enabled. With the plugin disabled, the `secret` type is unknown and the next upgrade stops at the saved object migration until the plugin is enabled again.
