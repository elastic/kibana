# Package registry (PoC)

Proof of concept. Reads signed packages from the Elastic Package Registry (EPR) for any Kibana consumer, without the Fleet plugin. It owns how Kibana talks to EPR; each consumer decides what a package's files mean. The connector catalog (`connector_catalog_epr`) is the first consumer.

## API

The setup and start contracts are the same: `registryUrl` and `createClient({ read? })`. A client has:

- `listVersions(name)`: the versions that support this Kibana, highest first. The Kibana version is sent without a build suffix such as `-SNAPSHOT`, as Fleet does.
- `getPackage(version, { include, maxUnpackedBytes, verification })`: downloads the zip and checks its signature before unpacking anything. Then it checks this Kibana against `conditions.kibana.version` in the package's `manifest.yml`, and unpacks the files `include` selects.
  - `verification: 'required'` refuses a package without a signature, or when the key cannot be read.
  - `verification: 'optional'` returns such a package with `status: 'unknown'`, as Fleet does.
  - A signature that does not verify is refused in both.
- `verifyPackageSignature(zip, signature)`: checks a zip the consumer already holds, for example an upload.

Registry paths are resolved against the registry, never against another host.

## Settings

Independent of Fleet's settings for now. Each mirrors a Fleet setting.

```yaml
xpack.packageRegistry.registryUrl: https://epr.elastic.co   # xpack.fleet.registryUrl
xpack.packageRegistry.proxyUrl: http://proxy.internal:3128  # xpack.fleet.registryProxyUrl
xpack.packageRegistry.gpgKeyPath: /path/to/GPG-KEY-elasticsearch   # xpack.fleet.packageVerification.gpgKeyPath
xpack.packageRegistry.isAirGapped: false                    # xpack.fleet.isAirGapped
```

`proxyUrl` applies to the default reader only. A consumer can pass its own reader: the connector catalog passes the actions reader, so `xpack.actions.proxyUrl`, `ssl`, `customHosts` and `allowedHosts` apply to it.

`gpgKeyPath` defaults to the key file that the Kibana build downloads for Fleet, `x-pack/platform/plugins/shared/fleet/target/keys/GPG-KEY-elasticsearch`. A development checkout does not have it; download https://artifacts.elastic.co/GPG-KEY-elasticsearch there, or set `gpgKeyPath`.

## Test helpers

`@kbn/package-registry-plugin/server/test_utils` builds package zips, signs them with a test key, and serves them from a fake registry reader.

## Moving Fleet onto it (not in this PoC)

1. Signature checks: Fleet's `package_verification.ts` calls `verifyPackageSignature`, and keeps its `unknown` handling.
2. Search and download: `fetchList`, `fetchFindLatestPackage`, `fetchInfo` and `fetchArchiveBuffer` call the client. Fleet keeps its archive cache and bundled packages.
3. Settings: Fleet's `registryUrl`, `registryProxyUrl`, `isAirGapped` and `packageVerification.gpgKeyPath` become deprecated aliases of these.
4. The build downloads the key for this plugin instead of Fleet.

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/package_registry
```
