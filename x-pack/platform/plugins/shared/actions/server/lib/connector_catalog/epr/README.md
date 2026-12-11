# Connector catalog from EPR

Syncs the connector catalog from an Elastic Package Registry (EPR) package. It does not use the Fleet plugin or its settings. Registry access, signature checks and Kibana version checks come from the package registry plugin (`package_registry`); this folder holds only the catalog rules. With `xpack.packageRegistry.backend: folder`, the package comes from a folder instead, for air-gapped installs. The EPR package signature, made with Elastic's GPG key, is the trust root, as in Fleet.

## How it works

1. At start, when `xpack.actions.catalog.enabled` is true and no catalog is stored, the actions plugin syncs the catalog from the package. A stored catalog is the last known working state, so start then sends no request; updates are left to the refresh task. Before it downloads a package, a sync compares the newest version in the registry with the stored `catalogVersion`, and stops when they are equal.
2. The source asks the package registry for the versions of the package that support this Kibana version, and takes the highest. A version with a prerelease tag, such as `2.0.0-beta.1`, is skipped unless `xpack.actions.catalog.epr.includePrerelease` is true, as Fleet installs prereleases only on request. Each package declares the Kibana versions it supports as a semver range in `conditions.kibana.version` of its `manifest.yml`, for example `^9.5.0 || ^10.0.0`. As in Fleet, a build suffix such as `-SNAPSHOT` is dropped from the Kibana version first. The package registry reads through the actions plugin's catalog reader, so the actions network settings apply, not `xpack.packageRegistry.proxyUrl`: `xpack.actions.proxyUrl` (with `proxyBypassHosts` / `proxyOnlyHosts`), `xpack.actions.ssl`, `xpack.actions.customHostSettings` and `xpack.actions.allowedHosts`. With a restricted `allowedHosts`, add the registry host. Each request has a 30 s timeout and a 10 MB limit, and follows no redirect.
3. The package registry downloads the zip and its `.zip.sig`, and checks the signature against Elastic's GPG key before unpacking anything. This is Fleet's check (`package_verification.ts`), with the same key file by default. The source asks for the `required` policy: unlike Fleet, which installs a package it cannot verify as "unknown", it refuses the catalog when the package has no signature, the signature does not verify, or the key cannot be read.
4. The package registry checks the Kibana version against that range again in the signed package, and refuses a package without a valid range. It does not rely on EPR's filtering alone.
5. The catalog sits in the package's `catalog/` folder, in the same layout as the remote catalog: `manifest.json`, the definitions, and the icons. The manifest `catalogVersion` must equal the package version.
6. The actions plugin checks each definition and icon against its sha256 in the manifest, and stores the catalog in `.kibana_connector_type_catalog`.
7. At start, the load trusts the stored catalog, as Fleet trusts an installed package. Kibana starts when the sync fails. A sync at start that runs longer than 5 minutes is stopped, and the stored catalog loads as after a failure.

A catalog update must never change a saved connector. Elastic does not upgrade a connector on the user's behalf, not even for a non-breaking change. The sync refuses a manifest, and writes nothing, when:

- its `catalogVersion` is lower than the stored one. An older signed package cannot roll the catalog back.
- it has the stored `catalogVersion` with other content.
- it drops or changes a stored `id@version`. Packages are cumulative, and a published version never changes.
- it lists more than 1 version of a connector id. The actions plugin registers 1 version per id, so a second version would replace the one saved connectors run. This rule can go once each connector runs its pinned version (elastic/kibana#302078).
- it lists an `id@version` twice.
- the stored manifest no longer parses, or its `catalogVersion` is not a semver version. A catalog that cannot be compared could hide a rollback.

Together, these rules mean a connector cannot move to a new version until each connector runs its pinned version (elastic/kibana#302078). Until then, a package can only add connector ids.

## Local development

To try catalog content before it is published, build a package from local spec files and sign it with a dev key:

```
node scripts/build_connector_catalog_package --specs <folder of declarative connector spec YAML>
```

- Every YAML file with `schemaVersion` under `--specs` is a spec. Each is checked with the parser the actions plugin uses, and its `metadata.icon.path` is read next to it.
- The package goes to `data/connector_catalog/packages`, with a new version on every build (`1.0.0-dev.<timestamp>`), so the sync takes it as an update.
- The dev key is created once, in `data/connector_catalog/dev_key`. Only a Kibana whose `gpgKeyPath` points to it trusts it.
- The script prints the settings to put in `config/kibana.dev.yml`: the folder backend, the folder, the dev key, and `includePrerelease`, because dev versions have a prerelease tag. Kibana syncs at start only when no catalog is stored, so to load a new build, restart Kibana on a clean Elasticsearch (`node scripts/es snapshot` starts with empty data by default).
- The update rules above apply in dev too. Once a spec is stored, raising its `version` does not help: keeping the old file lists 2 versions of the id, and removing it drops a stored `id@version`, and the sync refuses both and keeps the old catalog. To try a changed spec, start from a clean Elasticsearch so no catalog is stored, or give the connector a new id.

## Settings

```yaml
xpack.actions.catalog.enabled: true            # dev mode only
xpack.actions.catalog.epr.packageName: kibana_connector_specs
xpack.actions.catalog.epr.maxPackageSize: 10mb   # unpacked size of the catalog
xpack.actions.catalog.epr.includePrerelease: false   # also sync versions such as 2.0.0-beta.1 or a dev build
# Registry and key, shared with other consumers of the package registry plugin:
xpack.packageRegistry.registryUrl: https://epr.elastic.co
xpack.packageRegistry.gpgKeyPath: /path/to/GPG-KEY-elasticsearch
# Proxy, TLS and allowed hosts come from the actions settings, for example:
xpack.actions.proxyUrl: http://proxy.internal:3128
```

`xpack.packageRegistry.gpgKeyPath` defaults to Elastic's public key, committed with the package registry plugin; see its README.

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/actions/server/lib/connector_catalog
node scripts/jest x-pack/platform/plugins/shared/actions/scripts
node scripts/jest_integration x-pack/platform/plugins/shared/actions/server/integration_tests/connector_catalog_epr
```
