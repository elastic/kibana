/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import yauzl from 'yauzl';
import type { CatalogFileReader } from '@kbn/actions-plugin/server';

// Loaded lazily, same as Fleet does: only a node with the catalog enabled pays for it.
const loadOpenpgp = () => import('openpgp');

export interface EprPackageVersion {
  name: string;
  version: string;
  download: string;
  signaturePath?: string;
}

interface EprSearchItem {
  name: string;
  version: string;
  download: string;
  signature_path?: string;
}

/** Lists the package versions that match the Kibana version, highest first. */
export const listPackageVersions = async (
  {
    registryUrl,
    packageName,
    kibanaVersion,
  }: { registryUrl: string; packageName: string; kibanaVersion: string },
  { read, signal }: { read: CatalogFileReader; signal?: AbortSignal }
): Promise<EprPackageVersion[]> => {
  const url = new URL('search', `${registryUrl.replace(/\/+$/, '')}/`);
  url.searchParams.set('package', packageName);
  url.searchParams.set('all', 'true');
  // EPR treats every version below 1.0.0 as a prerelease.
  url.searchParams.set('prerelease', 'true');
  url.searchParams.set('kibana.version', kibanaVersion);
  const items: EprSearchItem[] = JSON.parse((await read(url.href, { signal })).toString('utf8'));
  return items
    .filter(({ name, version }) => name === packageName && semver.valid(version) !== null)
    .map(({ name, version, download: path, signature_path: signaturePath }) => ({
      name,
      version,
      download: path,
      signaturePath,
    }))
    .sort((a, b) => semver.rcompare(a.version, b.version));
};

/** Checks a detached armored OpenPGP signature of the zip bytes against a public key. */
export const verifyZipSignature = async ({
  zip,
  armoredSignature,
  armoredPublicKey,
}: {
  zip: Buffer;
  armoredSignature: string;
  armoredPublicKey: string;
}): Promise<{ verified: true; keyId: string } | { verified: false; error: string }> => {
  const openpgp = await loadOpenpgp();
  const verificationKeys = await openpgp.readKey({ armoredKey: armoredPublicKey });
  const signature = await openpgp.readSignature({ armoredSignature });
  // A plain Uint8Array: openpgp checks `instanceof Uint8Array`, which a Buffer from another realm
  // fails (as in Kibana's jsdom integration tests).
  const message = await openpgp.createMessage({ binary: Uint8Array.from(zip) });
  const {
    signatures: [first],
  } = await openpgp.verify({ message, signature, verificationKeys });
  if (!first) {
    return { verified: false, error: 'the signature file holds no signature' };
  }
  try {
    await first.verified;
    return { verified: true, keyId: first.keyID.toHex() };
  } catch (error) {
    return { verified: false, error: error instanceof Error ? error.message : String(error) };
  }
};

/**
 * Reads the files under `root` in a zip, keyed by their path relative to `root`.
 * Throws when the unpacked files exceed `maxBytes`.
 */
export const readZipFiles = (
  zip: Buffer,
  {
    root,
    include,
    maxBytes,
  }: { root: string; include: (path: string) => boolean; maxBytes: number }
): Promise<Map<string, Buffer>> =>
  new Promise((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (openError, zipFile) => {
      if (openError || !zipFile) {
        reject(openError ?? new Error('Unable to open the package zip'));
        return;
      }
      const files = new Map<string, Buffer>();
      let total = 0;
      const fail = (error: Error) => {
        zipFile.close();
        reject(error);
      };
      zipFile.on('error', reject);
      zipFile.on('end', () => resolve(files));
      zipFile.on('entry', (entry: yauzl.Entry) => {
        const { fileName, uncompressedSize } = entry;
        if (
          fileName.endsWith('/') ||
          !fileName.startsWith(root) ||
          !include(fileName.slice(root.length))
        ) {
          zipFile.readEntry();
          return;
        }
        total += uncompressedSize;
        if (total > maxBytes) {
          fail(new Error(`The package files exceed the limit of ${maxBytes} bytes`));
          return;
        }
        zipFile.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            fail(streamError ?? new Error(`Unable to read ${fileName}`));
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('error', fail);
          stream.on('end', () => {
            files.set(fileName.slice(root.length), Buffer.concat(chunks));
            zipFile.readEntry();
          });
        });
      });
      zipFile.readEntry();
    });
  });
