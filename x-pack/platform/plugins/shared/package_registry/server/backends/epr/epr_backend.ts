/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toPackageKibanaVersion } from '../../kibana_version';
import { redactUrl } from '../../redact_url';
import type { RegistryBackendFactory } from '../../types';
import { checkZipSignature } from '../zip_package/check_signature';
import { openPackageZip } from '../zip_package/package_zip';
import { readSignaturePath, searchPackageVersions } from './epr_search';

/**
 * The Elastic Package Registry at xpack.packageRegistry.registryUrl: `/search` lists versions,
 * and each version is a zip with a detached OpenPGP signature (`.zip.sig`), checked as Fleet
 * checks it.
 */
export const createEprBackend: RegistryBackendFactory = (
  { registryUrl },
  { kibanaVersion, read, readPublicKey }
) => {
  // Normalised as the URLs it is compared with are: lowercase host, no default port.
  const registryRoot = new URL(`${registryUrl.replace(/\/+$/, '')}/`).href;

  // Paths from the registry are resolved against it, never against another host.
  const toRegistryUrl = (path: string): string => {
    const url = new URL(path.replace(/^\/+/, ''), registryRoot);
    if (!url.href.startsWith(registryRoot)) {
      throw new Error(`Package path "${path}" is outside the registry`);
    }
    return url.href;
  };

  return {
    location: redactUrl(registryUrl),

    listVersions: (name, { signal }) =>
      searchPackageVersions(
        { registryUrl, packageName: name, kibanaVersion: toPackageKibanaVersion(kibanaVersion) },
        { read, signal }
      ),

    open: async ({ name, version, locator }, { verification: policy, signal }) => {
      const label = `${name}-${version}`;
      const { download } = locator;
      if (!download) {
        throw new Error(`${label} has no download path`);
      }
      const downloadUrl = toRegistryUrl(download);
      const signaturePath =
        locator.signaturePath ??
        (await readSignaturePath(
          toRegistryUrl(`package/${encodeURIComponent(name)}/${encodeURIComponent(version)}/`),
          { read, signal }
        ));
      // Refuse before downloading a zip that can never pass.
      if (policy === 'required' && !signaturePath) {
        throw new Error(`${label} has no signature file`);
      }
      const zip = await read(downloadUrl, { signal });
      // Checked before the zip is parsed.
      const verification = await checkZipSignature({
        label,
        zip,
        readSignature: signaturePath
          ? async () => (await read(toRegistryUrl(signaturePath), { signal })).toString('utf8')
          : undefined,
        missingSignatureReason: 'the registry has no signature for it',
        policy,
        readPublicKey,
      });
      return openPackageZip({ zip, name, version, verification });
    },
  };
};
