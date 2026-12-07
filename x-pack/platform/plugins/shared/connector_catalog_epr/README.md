# Connector catalog from EPR (PoC)

Proof of concept. Syncs the connector catalog from an Elastic Package Registry (EPR) package over HTTP. It does not use the Fleet plugin or its settings. It checks the package the way Fleet does: the EPR package signature, made with Elastic's GPG key, is the trust root.

## How it works

1. At start, the actions plugin runs the catalog sync with the source this plugin registers.
2. The source asks EPR for the versions of the package that support this Kibana version, and takes the highest. Each package declares the Kibana versions it supports as a semver range in `conditions.kibana.version` of its `manifest.yml`, for example `^9.5.0 || ^10.0.0`. As in Fleet, a build suffix such as `-SNAPSHOT` is dropped from the Kibana version first. Every request goes through the actions plugin's catalog reader, so the actions network settings apply: `xpack.actions.proxyUrl` (with `proxyBypassHosts` / `proxyOnlyHosts`), `xpack.actions.ssl`, `xpack.actions.customHosts` and `xpack.actions.allowedHosts`. With a restricted `allowedHosts`, add the registry host. Each request has a 30 s timeout and a 10 MB limit, and follows no redirect.
3. It downloads the zip and its `.zip.sig`, and checks the signature against Elastic's GPG key before unpacking anything. This is Fleet's check (`package_verification.ts`), with the same key file by default. Unlike Fleet, which installs a package it cannot verify as "unknown", the source refuses the catalog when the package has no signature, the signature does not verify, or the key cannot be read.
4. The source checks the Kibana version against that range again in the signed package, and refuses a package without a valid range. It does not rely on EPR's filtering alone.
5. The catalog sits in the package's `catalog/` folder, in the same layout as the remote catalog: `manifest.json`, the definitions, and the icons. The manifest `catalogVersion` must equal the package version.
6. The actions plugin checks each definition and icon against its sha256 in the manifest, and stores the catalog in `.kibana_connector_type_catalog`.
7. At start, the load trusts the stored catalog, as Fleet trusts an installed package. Kibana starts when the sync fails.

A catalog update must never change a saved connector. Elastic does not upgrade a connector on the user's behalf, not even for a non-breaking change. The sync refuses a manifest, and writes nothing, when:

- its `catalogVersion` is lower than the stored one. An older signed package cannot roll the catalog back.
- it has the stored `catalogVersion` with other content.
- it drops or changes a stored `id@version`. Packages are cumulative, and a published version never changes.
- it lists more than 1 version of a connector id. The actions plugin registers 1 version per id, so a second version would replace the one saved connectors run. This rule can go once each connector runs its pinned version (elastic/kibana#302078).
- it lists an `id@version` twice.

## Settings

```yaml
xpack.actions.catalog.enabled: true            # dev mode only
xpack.connectorCatalogEpr.enabled: true
xpack.connectorCatalogEpr.registryUrl: https://epr.elastic.co
xpack.connectorCatalogEpr.packageName: kibana_connector_specs
xpack.connectorCatalogEpr.gpgKeyPath: /path/to/GPG-KEY-elasticsearch
xpack.connectorCatalogEpr.maxPackageSize: 10mb   # unpacked size of the catalog
# Proxy, TLS and allowed hosts come from the actions settings, for example:
xpack.actions.proxyUrl: http://proxy.internal:3128
```

`gpgKeyPath` defaults to the key file that the Kibana build downloads for Fleet, `x-pack/platform/plugins/shared/fleet/target/keys/GPG-KEY-elasticsearch` (the default of `xpack.fleet.packageVerification.gpgKeyPath`). Only the file is read: no Fleet code runs. A development checkout does not have it; download https://artifacts.elastic.co/GPG-KEY-elasticsearch to that path, or set `gpgKeyPath`.

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/connector_catalog_epr
node scripts/jest_integration x-pack/platform/plugins/shared/connector_catalog_epr
```
