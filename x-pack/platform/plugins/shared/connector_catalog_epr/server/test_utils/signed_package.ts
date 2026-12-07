/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KeyObject } from 'crypto';
import { createHash, generateKeyPairSync, sign } from 'crypto';
import type { PrivateKey, PublicKey } from 'openpgp';
import yazl from 'yazl';

export const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

export interface CatalogDefinitionFile {
  id: string;
  version: string;
  yaml: string;
}

export interface CatalogPackageContent {
  packageName: string;
  version: string;
  definitions: CatalogDefinitionFile[];
  /** Defaults to the package version. */
  catalogVersion?: string;
  icons?: Record<string, Buffer>;
  /** Signs `catalog/manifest.json` into `catalog/manifest.json.sig`. */
  manifestSigningKey?: KeyObject;
}

export interface ManifestSigningKey {
  privateKey: KeyObject;
  /** PEM, as `xpack.actions.catalog.devPublicKeys` takes it. */
  publicKeyPem: string;
}

/** Generates an Ed25519 key pair for the catalog manifest signature. */
export const generateManifestSigningKey = (): ManifestSigningKey => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};

/** Returns the base64 Ed25519 signature of a manifest, as in `manifest.json.sig`. */
export const signManifest = (raw: string, privateKey: KeyObject): string =>
  sign(null, Buffer.from(raw, 'utf8'), privateKey).toString('base64');

/** Builds a catalog manifest in the layout the actions sync step reads. */
export const buildCatalogManifest = ({
  version,
  catalogVersion = version,
  definitions,
  icons = {},
}: CatalogPackageContent): string =>
  JSON.stringify({
    catalogVersion,
    connectors: definitions.map(({ id, version: specVersion, yaml }) => ({
      id,
      version: specVersion,
      definitionUrl: `definitions/${id.replace(/^\./, '')}/${specVersion}.yaml`,
      contentHash: `sha256:${sha256(yaml)}`,
    })),
    typeMetadata: Object.fromEntries(
      Object.entries(icons).map(([id, icon]) => [
        id,
        {
          icon: {
            path: `icons/${id.replace(/^\./, '')}.svg`,
            contentHash: `sha256:${sha256(icon)}`,
          },
        },
      ])
    ),
  });

/** Builds an EPR package zip with the catalog under `catalog/`. */
export const buildCatalogPackageZip = (content: CatalogPackageContent): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const { packageName, version, definitions, icons = {}, manifestSigningKey } = content;
    const root = `${packageName}-${version}`;
    const zip = new yazl.ZipFile();
    zip.addBuffer(
      Buffer.from(`name: ${packageName}\nversion: ${version}\n`),
      `${root}/manifest.yml`
    );
    const manifest = buildCatalogManifest(content);
    zip.addBuffer(Buffer.from(manifest), `${root}/catalog/manifest.json`);
    if (manifestSigningKey) {
      zip.addBuffer(
        Buffer.from(signManifest(manifest, manifestSigningKey)),
        `${root}/catalog/manifest.json.sig`
      );
    }
    for (const { id, version: specVersion, yaml } of definitions) {
      zip.addBuffer(
        Buffer.from(yaml),
        `${root}/catalog/definitions/${id.replace(/^\./, '')}/${specVersion}.yaml`
      );
    }
    for (const [id, icon] of Object.entries(icons)) {
      zip.addBuffer(icon, `${root}/catalog/icons/${id.replace(/^\./, '')}.svg`);
    }
    zip.addBuffer(Buffer.from('Outside the catalog folder.'), `${root}/docs/README.md`);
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
    message: await openpgp.createMessage({ binary: zip }),
    signingKeys: privateKey,
    detached: true,
  });
};
