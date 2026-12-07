# Connector catalog from EPR (PoC)

Proof of concept. Syncs the connector catalog from an Elastic Package Registry (EPR) package with plain HTTP. It does not use the Fleet plugin. EPR is only the transport: the actions plugin checks the catalog the same way for every source.

## How it works

1. At start, the actions plugin runs the catalog sync with the source this plugin registers.
2. The source asks EPR for the versions of the package that support this Kibana version, and takes the highest.
3. It downloads the zip. With `publicKeyPath` set, it also checks the EPR package signature (`.zip.sig`, OpenPGP) and refuses a package that fails, before unpacking it.
4. The catalog sits in the package's `catalog/` folder, in the same layout as the remote catalog: `manifest.json`, `manifest.json.sig`, the definitions, and the icons. The manifest `catalogVersion` must equal the package version.
5. The actions plugin checks the manifest's detached OpenPGP signature against the public keys in the Kibana build, then each definition and icon against its sha256 in the manifest. OpenPGP is the format Elastic already signs packages with, so one signing setup serves both. It stores the manifest with its signature in `.kibana_connector_type_catalog`.
6. At every start, the load checks the stored manifest signature and each stored definition again. The index is not trusted more than the network. A failed manifest check registers nothing, and a failed definition is skipped. Kibana starts in both cases.

A catalog update must never change a saved connector. Elastic does not upgrade a connector on the user's behalf, not even for a non-breaking change. The sync refuses a manifest, and writes nothing, when:

- its `catalogVersion` is lower than the stored one. An older signed package cannot roll the catalog back.
- it has the stored `catalogVersion` with other content.
- it drops or changes a stored `id@version`. Packages are cumulative, and a published version never changes.
- it lists more than 1 version of a connector id. The actions plugin registers 1 version per id, so a second version would replace the one saved connectors run. This rule can go once each connector runs its pinned version (elastic/kibana#302078).
- it lists an `id@version` twice.

## Settings

```yaml
xpack.actions.catalog.enabled: true            # dev mode only
xpack.actions.catalog.devPublicKeys: [<armored OpenPGP public key>]   # dev mode only, next to the keys in the build
xpack.connectorCatalogEpr.enabled: true
xpack.connectorCatalogEpr.registryUrl: https://epr.elastic.co
xpack.connectorCatalogEpr.packageName: kibana_connector_specs
xpack.connectorCatalogEpr.publicKeyPath: /path/to/public-key.asc   # optional
xpack.connectorCatalogEpr.requestTimeout: 30s
xpack.connectorCatalogEpr.maxPackageSize: 10mb
```

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/connector_catalog_epr
node scripts/jest_integration x-pack/platform/plugins/shared/connector_catalog_epr
```
