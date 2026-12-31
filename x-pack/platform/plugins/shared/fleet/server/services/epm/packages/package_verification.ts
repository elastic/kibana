/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';

import type { Key } from 'openpgp';
import type { Logger } from '@kbn/logging';

import type { PackageVerificationResult } from '../../../types';

import * as Registry from '../registry';

import { appContextService } from '../../app_context';
import type { Installation } from '../../../types';

interface VerificationResult {
  isVerified: boolean;
  keyId: string;
}

// Loaded lazily, as the openpgp v6 cjs build fails to load when `document` is defined (e.g. jsdom
// test environments), which would break any module importing this one.
const loadOpenpgp = () => import('openpgp');

let cachedKey: Key | undefined | null = null;

export async function getGpgKeyIdOrUndefined(): Promise<string | undefined> {
  const key = await getGpgKeyOrUndefined();

  if (!key) return undefined;

  return key.getKeyID().toHex();
}

export async function getGpgKeyOrUndefined(): Promise<Key | undefined> {
  if (cachedKey !== null) return cachedKey;

  cachedKey = await _readGpgKey();
  return cachedKey;
}

export async function _readGpgKey(): Promise<Key | undefined> {
  const config = appContextService.getConfig();
  const logger = appContextService.getLogger();
  const gpgKeyPath = config?.packageVerification?.gpgKeyPath;
  if (!gpgKeyPath) {
    logger.warn('GPG key path not configured at "xpack.fleet.packageVerification.gpgKeyPath"');
    return undefined;
  }

  let buffer: Buffer;
  try {
    buffer = await readFile(gpgKeyPath);
  } catch (e) {
    logger.warn(`Unable to retrieve GPG key from '${gpgKeyPath}': ${e.code}`);
    return undefined;
  }
  let key;
  try {
    const openpgp = await loadOpenpgp();
    key = await openpgp.readKey({
      armoredKey: buffer.toString(),
    });
  } catch (e) {
    logger.warn(`Unable to parse GPG key from '${gpgKeyPath}': ${e}`);
    return undefined;
  }

  // openpgp checks key flags and primary key algorithm and strength when looking for a signing key.
  // Warn early, as packages verified with an unusable key would be reported as unverified.
  try {
    await key.getSigningKey();
  } catch (e) {
    logger.warn(
      `GPG key from '${gpgKeyPath}' cannot be used to verify package signatures, packages will be reported as unverified: ${e}`
    );
  }

  return key;
}

const getPackageVerificationMode = () =>
  appContextService.getConfig()?.packageVerification?.mode ?? 'enforce';

export async function verifyPackageArchiveSignature({
  pkgName,
  pkgVersion,
  pkgArchiveBuffer,
  logger,
}: {
  pkgName: string;
  pkgVersion: string;
  pkgArchiveBuffer: Buffer | undefined;
  logger: Logger;
}): Promise<PackageVerificationResult> {
  if (getPackageVerificationMode() === 'off') {
    logger.debug(`Package verification is turned off, not verifying ${pkgName}-${pkgVersion}`);
    return { verificationStatus: 'unknown' };
  }

  const verificationKey = await getGpgKeyOrUndefined();
  if (!verificationKey) {
    logger.warn(`Not performing package verification as no local verification key found`);
    return { verificationStatus: 'unknown' };
  }
  const verificationKeyId = verificationKey.getKeyID().toHex();

  let pkgArchiveSignature: string | undefined;
  try {
    pkgArchiveSignature = await Registry.getPackageArchiveSignatureOrUndefined({
      pkgName,
      pkgVersion,
      logger,
    });
  } catch (e) {
    logger.warn(`Unable to retrieve the signature of package ${pkgName}-${pkgVersion}: ${e}`);
  }

  if (!pkgArchiveSignature) {
    logger.warn(`Package ${pkgName}-${pkgVersion} has no signature, it is unverified.`);
    return { verificationStatus: 'unverified', verificationKeyId, signatureUnavailable: true };
  }

  if (!pkgArchiveBuffer) {
    logger.warn(`Archive not found for package ${pkgName}-${pkgVersion}, it is unverified.`);
    return { verificationStatus: 'unverified', verificationKeyId };
  }

  const { isVerified, keyId } = await _verifyPackageSignature({
    pkgArchiveBuffer,
    pkgArchiveSignature,
    verificationKey,
    logger,
  });

  return { verificationStatus: isVerified ? 'verified' : 'unverified', verificationKeyId: keyId };
}

/** Whether a verification result prevents installing the package, unless it is forced. */
export const isPackageVerificationBlocking = ({
  verificationStatus,
  signatureUnavailable,
}: PackageVerificationResult): boolean => {
  if (verificationStatus !== 'unverified') return false;
  return !(signatureUnavailable && getPackageVerificationMode() === 'warn');
};

async function _verifyPackageSignature({
  pkgArchiveBuffer,
  pkgArchiveSignature,
  verificationKey,
  logger,
}: {
  pkgArchiveBuffer: Buffer;
  pkgArchiveSignature: string;
  verificationKey: Key;
  logger: Logger;
}): Promise<VerificationResult> {
  const openpgp = await loadOpenpgp();
  const signature = await openpgp.readSignature({
    armoredSignature: pkgArchiveSignature,
  });

  const message = await openpgp.createMessage({
    binary: pkgArchiveBuffer,
    format: 'binary',
  });

  const verificationResult = await openpgp.verify({
    verificationKeys: verificationKey,
    signature,
    message,
    format: 'binary',
    config: {
      // See https://github.com/openpgpjs/openpgpjs/blob/d6145ac73eebcf66bdeb0873aa60fc49361e1aeb/src/message.js#L800-L809
      // Essentially, since the sha1 key was reformmated to sha256 as part of https://github.com/elastic/elasticsearch/issues/85876,
      // there's an error around the creation timestamp for the key/signature. Passing this config allows the verification to succeed
      // despite the key being reformatted.
      allowInsecureVerificationWithReformattedKeys: true,
    },
  });

  const signatureVerificationResult = verificationResult.signatures[0];

  let isVerified = false;
  try {
    isVerified = await signatureVerificationResult.verified;
  } catch (e) {
    logger.error(`Error verifying package signature: ${e}`);
  }
  return { isVerified, keyId: verificationKey.getKeyID().toHex() };
}

type InstallationVerificationKeys = Pick<
  Installation,
  'verification_status' | 'verification_key_id'
>;

export function formatVerificationResultForSO(
  verificationResult: PackageVerificationResult
): InstallationVerificationKeys {
  const verification: InstallationVerificationKeys = {
    verification_status: verificationResult.verificationStatus,
  };

  if (verificationResult.verificationKeyId) {
    verification.verification_key_id = verificationResult.verificationKeyId;
  }

  return verification;
}
