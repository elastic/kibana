# Package registry

Reads signed packages from the Elastic Package Registry (EPR), or from a folder for air-gapped installs, for any Kibana consumer, without the Fleet plugin. It owns how Kibana talks to EPR; each consumer decides what a package's files mean. The connector catalog of the actions plugin is the first planned consumer.

## Architecture

The plugin has a generic client and one backend per kind of registry.

- **Backend** (`server/backends`): speaks the API of one kind of registry. It lists the versions of a package, fetches a version, checks its signature, and reads its files. `xpack.packageRegistry.backend` selects it: `epr` or `folder`. Both read the same signed zips, with the shared code in `backends/zip_package`. Another kind, such as the Workflows library CDN, is a new `RegistryBackendFactory` in `REGISTRY_BACKENDS`; it takes its own settings from the plugin config.
- **Client** (`registry_client.ts`): applies the rules every backend shares:
  - the verification policy;
  - the Kibana version range the package declares;
  - the total size of the files read.

## API

The setup and start contracts are the same: `location` (the registry URL without credentials, or the folder, for display) and `createClient({ read? })`. A client has:

- `listVersions(name, { includePrerelease? })`: the versions that support this Kibana, highest first. Versions with a semver prerelease tag, such as `2.0.0-beta.1`, are left out unless `includePrerelease` is true. EPR's 0.x versions, which it also calls prereleases, are listed.
- `openPackage(version, { verification, maxUnpackedBytes })`: fetches the version and checks its signature before anything is unpacked, then checks this Kibana against the package's range. Files are read on demand with `listFiles()` and `readFile(path)`, within `maxUnpackedBytes` in total.
  - `verification: 'required'` refuses a package that cannot be verified: no signature, or no key.
  - `verification: 'optional'` returns such a package with `status: 'unknown'`, as Fleet does, in dev mode only. Outside dev mode it acts as `required`, so a production Kibana only uses packages that verify.
  - A signature that does not verify is refused in both.
- `getPackage(version, { include, ... })`: `openPackage`, then reads the files `include` selects.
- `verifyPackageSignature(content, signature)`: checks content the consumer already holds, for example an upload.

### The EPR backend

- `listVersions` calls `/search` with the Kibana version, without a build suffix such as `-SNAPSHOT`, as Fleet does.
- A version is a zip with a detached OpenPGP signature (`.zip.sig`). With the `required` policy, a version without a signature is refused before the zip is downloaded.
- The Kibana range is `conditions.kibana.version` in the package's `manifest.yml`.
- Files are unpacked one at a time, when read.
- Registry paths are resolved against the registry, never against another host or a parent path.
- The `/search` response is validated, and the `name` and `version` in the signed `manifest.yml` must match the listed version.
- A zip that lists a file twice is refused; yauzl refuses absolute paths and `..` in entry names.

### The folder backend

For air-gapped installs. `xpack.packageRegistry.packagesPath` is a folder on the Kibana host holding the files EPR serves, downloaded from it: `<name>-<version>.zip` and its signature `<name>-<version>.zip.sig`. To update, add a newer pair.

- `listVersions` lists the zips named after the package, and leaves out a version whose `conditions.kibana.version` excludes this Kibana. That listing reads the range without the signature check; `openPackage` checks both.
- Signatures, the Kibana range, the manifest name and version, and the size limits are checked as for EPR. A zip is at most 10 MB.
- Only the file named after the package version is opened, in the folder itself.
- It sends no network request, so it works with `isAirGapped: true`.

## Settings

Independent of Fleet's settings for now. Each mirrors a Fleet setting.

```yaml
xpack.packageRegistry.backend: epr                          # epr, or folder for air-gapped installs
xpack.packageRegistry.registryUrl: https://epr.elastic.co   # xpack.fleet.registryUrl
xpack.packageRegistry.proxyUrl: http://proxy.internal:3128  # xpack.fleet.registryProxyUrl
xpack.packageRegistry.ssl.certificateAuthorities: /path/to/ca.pem   # for a mirror with a private CA; replaces the default trust store
xpack.packageRegistry.ssl.verificationMode: full            # full, certificate (no host name check) or none (no check at all)
xpack.packageRegistry.gpgKeyPath: /path/to/GPG-KEY-elasticsearch   # xpack.fleet.packageVerification.gpgKeyPath
xpack.packageRegistry.isAirGapped: false                    # xpack.fleet.isAirGapped: no network request, from any reader
xpack.packageRegistry.packagesPath: /var/lib/kibana/packages # the folder backend's folder
```

On serverless, `backend` is always `epr`, and `isAirGapped` and `packagesPath` cannot be set: a project is never air-gapped and has no folder of its own.

`proxyUrl` and `ssl` apply to the default reader only. `ssl` is not in Fleet, which relies on `NODE_EXTRA_CA_CERTS`; there is no client certificate setting yet. The CA files are read at start, and a wrong path stops Kibana. `ssl` applies to the connection to the registry only. An https proxy is always checked against the default trust store, so a private-CA proxy needs `NODE_EXTRA_CA_CERTS`, as in Fleet. A consumer can pass its own reader, so that its own network settings apply. For example, the connector catalog can pass the actions reader, so that `xpack.actions.proxyUrl`, `ssl`, `customHostSettings` and `allowedHosts` apply to it.

`gpgKeyPath` defaults to Elastic's public GPG key, committed with this plugin in `server/keys/gpg_key_elasticsearch`. Development checkouts and distributions use the same file. Two guards protect it:

- `server/keys/gpg_key.test.ts` checks that it is a public key, and that its SHA-512 is the one the Kibana build pins for Fleet's copy (`src/dev/build/tasks/fleet/download_elastic_gpg_key.ts`). Replacing the key means changing that hash too, and the two copies cannot drift apart.
- CODEOWNERS asks @elastic/kibana-security to review any change in `server/keys/`.

When Elastic rotates its key, update both the file and Fleet's pinned hash.

`registryUrl` may hold a user name and password for a mirror. They are left out of the `location` the contract shows, and out of the default reader's errors.

## Test helpers

`@kbn/package-registry-plugin/server/test_helpers` builds package zips, signs them with a test key, and serves them from a fake registry reader.

## Moving Fleet onto it (not done yet)

1. Signature checks: Fleet's `package_verification.ts` calls `verifyPackageSignature`, and keeps its `unknown` handling. Fleet installs unverified packages in production when the user forces it, so the dev-mode-only `optional` policy would need an explicit, per-call way to accept them.
2. Search and download: `fetchList`, `fetchFindLatestPackage`, `fetchInfo` and `fetchArchiveBuffer` call the client. Fleet keeps its archive cache and bundled packages.
3. Settings: Fleet's `registryUrl`, `registryProxyUrl`, `isAirGapped` and `packageVerification.gpgKeyPath` become deprecated aliases of these.

## Tests

```
node scripts/jest x-pack/platform/plugins/shared/package_registry
```
