/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { PrivateKey, PublicKey } from 'openpgp';
import yazl from 'yazl';

export const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

export interface PackageZipContent {
  name: string;
  version: string;
  /** conditions.kibana.version of manifest.yml. Null leaves it out. */
  kibanaVersionRange?: string | null;
  /** Files by path relative to the package root, next to manifest.yml. */
  files?: Record<string, string | Buffer>;
  /** Replaces the manifest.yml built from the fields above. */
  manifestYaml?: string;
}

/** Builds an EPR package zip: `<name>-<version>/manifest.yml` and the given files. */
export const buildPackageZip = ({
  name,
  version,
  kibanaVersionRange = '^9.5.0',
  files = {},
  manifestYaml,
}: PackageZipContent): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const root = `${name}-${version}`;
    const zip = new yazl.ZipFile();
    zip.addBuffer(
      Buffer.from(
        manifestYaml ??
          `name: ${name}\nversion: ${version}\n` +
            (kibanaVersionRange === null
              ? ''
              : `conditions:\n  kibana:\n    version: "${kibanaVersionRange}"\n`)
      ),
      `${root}/manifest.yml`
    );
    for (const [path, content] of Object.entries(files)) {
      zip.addBuffer(Buffer.from(content), `${root}/${path}`);
    }
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on('error', reject);
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
  });

// Loaded lazily: the openpgp cjs build fails to load in the integration test environment.
const loadOpenpgp = () => import('openpgp');

export interface SigningKey {
  privateKey: PrivateKey;
  publicKey: PublicKey;
}

export const generateSigningKey = async (): Promise<SigningKey> => {
  const openpgp = await loadOpenpgp();
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: 'curve25519',
    userIDs: [{ name: 'test' }],
    format: 'object',
  });
  return { privateKey, publicKey };
};

/** Returns an armored detached signature, like the `.zip.sig` files EPR serves. */
export const signZip = async (zip: Buffer, { privateKey }: SigningKey): Promise<string> => {
  const openpgp = await loadOpenpgp();
  return openpgp.sign({
    message: await openpgp.createMessage({ binary: Uint8Array.from(zip) }),
    signingKeys: privateKey,
    detached: true,
  });
};
