# Connector catalog from EPR

Syncs the connector catalog from an Elastic Package Registry (EPR) package. It does not use the Fleet plugin or its settings. Registry access, signature checks and Kibana version checks come from the package registry plugin (`package_registry`); this folder holds only the catalog rules. With `xpack.packageRegistry.backend: folder`, the package comes from a folder instead, for air-gapped installs. The EPR package signature, made with Elastic's GPG key, is the trust root, as in Fleet.

## How it works

1. At start, when `xpack.actions.catalog.enabled` is true and no catalog is stored, the actions plugin syncs the catalog from the package. A stored catalog is the last known working state, so start then sends no request; updates are left to the refresh task. Before it downloads a package, a sync compares the newest version in the registry with the stored `catalogVersion`, and stops when they are equal.
2. The source asks the package registry for the versions of the package that support this Kibana version, and takes the highest. A version with a prerelease tag, such as `2.0.0-beta.1`, is skipped unless `xpack.actions.catalog.epr.includePrerelease` is true, as Fleet installs prereleases only on request. Each package declares the Kibana versions it supports as a semver range in `conditions.kibana.version` of its `manifest.yml`, for example `^9.5.0 || ^10.0.0`. As in Fleet, a build suffix such as `-SNAPSHOT` is dropped from the Kibana version first. The package registry plugin reads the registry with its own settings (`xpack.packageRegistry.registryUrl` and `proxyUrl`), not the `xpack.actions` network settings, so `xpack.actions.allowedHosts` does not apply to it. Each request has a timeout and a size limit, and follows no redirect.
3. The package registry downloads the zip and its `.zip.sig`, and checks the signature against Elastic's GPG key before unpacking anything. This is Fleet's check (`package_verification.ts`), with the same key file by default. The source asks for the `required` policy: unlike Fleet, which installs a package it cannot verify as "unknown", it refuses the catalog when the package has no signature, the signature does not verify, or the key cannot be read.
4. The package registry checks the Kibana version against that range again in the signed package, and refuses a package without a valid range. It does not rely on EPR's filtering alone.
5. The catalog is the package's `kibana/connector_type/` folder, a content package asset (package spec format 3.8.0): one folder per connector id, named without its leading dot, with a `<MAJOR.MINOR.PATCH>.yaml` definition per version and an optional `icon.svg`. The package has no manifest of its own: the signature covers every file. The source builds a manifest in memory from the files. The package version is the catalog version, a definition's hash is the hash of its file, and an icon's hash is the `metadata.icon.contentHash` its definition pins. A definition whose `id` does not match its folder refuses the catalog. The icon path in `metadata.icon.path` is relative to the definition file, so `icon.svg`.
6. The actions plugin checks each icon against the hash its definition pins, and stores the catalog in `.kibana_connector_type_catalog`.
7. At start, the load trusts the stored catalog, as Fleet trusts an installed package. Kibana starts when the sync fails. A sync at start that runs longer than 5 minutes is stopped, and the stored catalog loads as after a failure.

A catalog update never changes which `major.minor` a saved connector uses. Elastic does not upgrade a connector on the user's behalf to a new minor, not even for a non-breaking change. The only change a connector sees is a new patch of its own `major.minor` (see below). The sync refuses a manifest, and writes nothing, when:

- its `catalogVersion` is lower than the stored one. An older signed package cannot roll the catalog back.
- it has the stored `catalogVersion` with other content.
- it drops or changes a stored `id@version`. Packages are cumulative, and a published version never changes.
- it lists an `id@version` twice.
- the stored manifest no longer parses, or its `catalogVersion` is not a semver version. A catalog that cannot be compared could hide a rollback.

A package may list several versions of a connector id. A definition version has 3 parts, `major.minor.patch`. A saved connector is pinned to 2 parts, `major.minor`. The actions plugin registers one versioned type per id, with 1 entry per `major.minor`: the highest stored patch. The load builds only that patch, because a lower patch can never run.

- A connector pinned to `1.5` runs the highest loaded `1.5.z`. It validates and runs with that patch. A new patch changes what the connector runs, and nothing is written to the saved object.
- A new minor never changes what an older pin runs. `1.6.0` has no effect on a connector pinned to `1.5`.
- The API, the saved object and the UI show the pin (`1.5`). The event log field `kibana.action.spec_version` holds the patch that ran (`1.5.1`).
- A 2-part definition version is not valid in a package file name, a manifest row or a definition.
- A patch that fails to build stops its `major.minor` on that node. A connector pinned to it fails closed with a non-retryable error that names the patch, and does not fall back to a lower patch. This also holds when the node built a lower patch on an earlier load. Other minors of the connector are not affected. A later load that builds a higher patch recovers the pin.

## Local development

To try catalog content before it is published, build a package from local spec files and sign it with a dev key:

```
node scripts/build_connector_catalog_package --specs <folder of declarative connector spec YAML>
```

- Every YAML file with `schemaVersion` under `--specs` is a spec. Each is checked with the parser the actions plugin uses. Its `metadata.icon.path` is read next to it, and the package keeps the icon as `icon.svg` next to the definition, with the path in the definition changed to match.
- The package is a content package (`format_version: 3.8.0`) with the specs under `kibana/connector_type/`. It goes to `data/connector_catalog/packages`, with a new version on every build (`1.0.0-dev.<timestamp>`), so the sync takes it as an update.
- The dev key is created once, in `data/connector_catalog/dev_key`. Only a Kibana whose `gpgKeyPath` points to it trusts it.
- The script prints the settings to put in `config/kibana.dev.yml`: the folder backend, the folder, the dev key, and `includePrerelease`, because dev versions have a prerelease tag. Kibana syncs at start only when no catalog is stored, so to load a new build, restart Kibana on a clean Elasticsearch (`node scripts/es snapshot` starts with empty data by default).
- A definition version has 3 parts (`1.1.0`). A stored catalog from before this rule has 2-part versions. The load skips those rows with a warning, so start from a clean Elasticsearch.
- The update rules above apply in dev too. Once a spec is stored, changing it does not help: the same `id@version` with other content is refused, and so is removing it, and the sync keeps the old catalog. To try a changed spec, raise its `version` (a patch bump such as `1.1.0` to `1.1.1` changes what a connector pinned to `1.1` runs) and keep the old file, start from a clean Elasticsearch so no catalog is stored, or give the connector a new id.

## Settings

```yaml
xpack.actions.catalog.enabled: true            # dev mode only
xpack.actions.catalog.epr.packageName: kibana_connector_type_catalog
xpack.actions.catalog.epr.maxPackageSize: 10mb   # unpacked size of the catalog
xpack.actions.catalog.epr.includePrerelease: false   # also sync versions such as 2.0.0-beta.1 or a dev build
# Registry and key, shared with other consumers of the package registry plugin:
xpack.packageRegistry.registryUrl: https://epr.elastic.co
xpack.packageRegistry.gpgKeyPath: /path/to/GPG-KEY-elasticsearch
# The proxy for registry requests is a package registry setting, not an actions one:
xpack.packageRegistry.proxyUrl: http://proxy.internal:3128
# A registry mirror with a private CA:
xpack.packageRegistry.ssl.certificateAuthorities: /path/to/ca.pem
```

`xpack.packageRegistry.gpgKeyPath` defaults to Elastic's public key, committed with the package registry plugin; see its README.

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/actions/server/lib/connector_catalog
node scripts/jest x-pack/platform/plugins/shared/actions/scripts
node scripts/jest_integration x-pack/platform/plugins/shared/actions/server/integration_tests/connector_catalog_epr
```
