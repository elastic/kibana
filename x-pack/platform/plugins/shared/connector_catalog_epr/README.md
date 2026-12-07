# Connector catalog from EPR (PoC)

Proof of concept. Syncs the connector catalog from a signed Elastic Package Registry (EPR) package with plain HTTP. It does not use the Fleet plugin.

## How it works

1. At start, the actions plugin runs the catalog sync with the source this plugin registers.
2. The source asks EPR for the versions of the package that support this Kibana version, and takes the highest.
3. It downloads the zip and its `.zip.sig`, and checks the OpenPGP signature against the key in `publicKeyPath`. Nothing is read from a package that fails the check.
4. The catalog sits in the package's `catalog/` folder, in the same layout as the remote catalog: `manifest.json`, the definitions, and the icons. The manifest `catalogVersion` must equal the package version.
5. The sync checks each definition and icon against its sha256 in the manifest, stores what is missing in `.kibana_connector_type_catalog`, and replaces the manifest. The start load then registers the types.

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
xpack.connectorCatalogEpr.publicKeyPath: /path/to/public-key.asc
xpack.connectorCatalogEpr.requestTimeout: 30s
xpack.connectorCatalogEpr.maxPackageSize: 10mb
```

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/connector_catalog_epr
node scripts/jest_integration x-pack/platform/plugins/shared/connector_catalog_epr
```
