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

## Open decisions about secret providers

These came up while secret providers were reviewed ([#312365](https://github.com/elastic/kibana/pull/312365)). What is open is not implemented.

- **Network settings.** Secret providers should follow the network settings of connectors (`xpack.actions`: proxy, TLS, allowed hosts, settings per host) instead of their own. The `secrets` plugin must not depend on the `actions` plugin, so the plan is that `actions` optionally depends on `secrets` and registers its settings at setup. That changes the connectors plugin and needs a review of ResponseOps, so it comes as a pull request of its own. The work exists as a commit that #312365 reverts. Until it lands there are no allowed hosts and no settings per host for secret providers.
- **Privileges.** Workflows uses one privilege, part of Workflows: All, for secrets and secret providers. Open with product: a separate privilege for managing secret providers, which hold cloud credentials, that a role has to opt in to. Whether a platform Secrets feature should own the privileges instead of each consumer (see [Consumers](#consumers)) was also asked in the review. A separate privilege limits who can store credentials. It does not limit what a user who manages secrets can reference through a provider that exists, which only the permissions of the credentials do. Decide before the plugin is turned on: afterwards, moving a privilege needs the privilege deprecation process.
- **Spaces.** A secret provider belongs to one space, like a secret and like a connector. Product decided that secrets are space aware for now. The space is also the boundary of who can use the credentials of a provider. The cost is that a team with one cloud account creates, and rotates, the same provider in each space. Two ways to remove it later: share a provider with more spaces, which the saved object type can be converted to, or preconfigure providers in `kibana.yml` for every space, as connectors do. Both need the privilege decision first.
- **Writing to a secret manager.** Kibana never creates, changes or deletes anything in a secret manager: it checks the credentials of a provider, and will read the references a user gives. If a plugin later creates secrets there, their names need a fixed prefix that identifies the deployment and the plugin, so that customers can grant write access to that prefix only. The format has to fit every supported secret manager, for example the characters and the 127 character limit of Azure Key Vault names.
- **Auth types.** A provider stores its auth type, and the only one is an AWS access key. Temporary credentials, assuming a role and the identity of the host Kibana runs on are not supported. Each is a new auth type of the same provider type, not a new provider type. An auth type without credentials stores an empty credentials object, which needs no change to the saved object or the routes. The AWS access key reuses the auth type of connectors with an empty context, which works because that auth type reads nothing from it. An auth type that reads its context, for example one that fetches a token, needs a real one first: check what the auth type reads before reusing it.
- **Testing a provider.** The test of a provider proves that its credentials are valid. It does not prove that they can read a given secret, and its result does not name the identity they belong to. A test of one reference is planned with the creation of secrets from a provider.

## Running it locally

Add to `config/kibana.dev.yml`:

```yaml
xpack.secrets.enabled: true
```

Secret values are encrypted, so Kibana also needs `xpack.encryptedSavedObjects.encryptionKey`. When running from source, the encrypted saved objects plugin defaults it to a fixed development key; a distribution build has no default.

Once secrets are stored, keep the plugin enabled. With the plugin disabled, the `secret` type is unknown and the next upgrade stops at the saved object migration until the plugin is enabled again.
