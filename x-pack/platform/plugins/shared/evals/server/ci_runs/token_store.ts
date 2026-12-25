/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { SavedObjectsErrorHelpers, type SavedObjectsClientContract } from '@kbn/core/server';
import type { EncryptedSavedObjectsPluginStart } from '@kbn/encrypted-saved-objects-plugin/server';
import {
  EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
  type EvalsCiBuildkiteTokenAttributes,
} from '../saved_objects/ci_buildkite_token';

export interface CiTokenStoreDependencies {
  soClient: SavedObjectsClientContract;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
}

export interface CiTokenStatus {
  configured: boolean;
  updatedAt?: string;
}

/** Deterministic id so each user has at most one token document. */
export const toCiTokenId = (owner: string): string =>
  createHash('sha256').update(owner).digest('hex');

export const getCiTokenStatus = async (
  { soClient }: Pick<CiTokenStoreDependencies, 'soClient'>,
  owner: string
): Promise<CiTokenStatus> => {
  try {
    const { attributes } = await soClient.get<Partial<EvalsCiBuildkiteTokenAttributes>>(
      EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
      toCiTokenId(owner)
    );
    return { configured: true, updatedAt: attributes.updatedAt };
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return { configured: false };
    }
    throw error;
  }
};

export const saveCiToken = async (
  { soClient }: Pick<CiTokenStoreDependencies, 'soClient'>,
  owner: string,
  token: string
): Promise<CiTokenStatus> => {
  const now = new Date().toISOString();
  const attributes: EvalsCiBuildkiteTokenAttributes = {
    owner,
    token,
    createdAt: now,
    updatedAt: now,
  };

  await soClient.create(EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE, attributes, {
    id: toCiTokenId(owner),
    overwrite: true,
    managed: true,
  });

  return { configured: true, updatedAt: now };
};

export const deleteCiToken = async (
  { soClient }: Pick<CiTokenStoreDependencies, 'soClient'>,
  owner: string
): Promise<void> => {
  try {
    await soClient.delete(EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE, toCiTokenId(owner));
  } catch (error) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
      throw error;
    }
  }
};

/** Returns the caller's decrypted token, or `undefined` when they haven't saved one. */
export const getDecryptedCiToken = async (
  { encryptedSavedObjects }: Pick<CiTokenStoreDependencies, 'encryptedSavedObjects'>,
  owner: string
): Promise<string | undefined> => {
  const client = encryptedSavedObjects.getClient({
    includedHiddenTypes: [EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE],
  });

  try {
    const { attributes } = await client.getDecryptedAsInternalUser<EvalsCiBuildkiteTokenAttributes>(
      EVALS_CI_BUILDKITE_TOKEN_SAVED_OBJECT_TYPE,
      toCiTokenId(owner)
    );
    // AAD binds the token to `owner`; this guards against an id collision all the same.
    return attributes.owner === owner ? attributes.token : undefined;
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};
