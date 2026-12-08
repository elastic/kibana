/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';

export type UnitApiKeyComponentType = 'source' | 'destination';

/** An API key created for a unit component, recorded on the unit's configuration saved object. */
export interface UnitApiKey {
  key_id: string;
  component_type: UnitApiKeyComponentType;
  component_id: string;
  created_at: string;
}

export interface InvalidateApiKeysResult {
  invalidated_api_keys: string[];
  previously_invalidated_api_keys: string[];
  error_count: number;
}

/** Resolves to `null` when the license does not enable security. */
export type InvalidateApiKeysAsInternalUser = (
  ids: string[]
) => Promise<InvalidateApiKeysResult | null>;

interface UnitSources {
  sources?: Array<{ id?: string }>;
}

/**
 * A source key this young, whose source a save has never seen, may belong to another save that is
 * adding the source. Generous on purpose, as it only has to outlast one request.
 */
export const PENDING_API_KEY_GRACE_PERIOD_MS = 10 * 60 * 1000;

/**
 * Collectors may still write with a destination key no save stored, or with one a save replaced,
 * until a rollout or the republish task catches up. Provisional. Keep it longer than the 30 minute
 * republish interval.
 */
export const REPLACED_API_KEY_RETIREMENT_PERIOD_MS = 60 * 60 * 1000;

/**
 * The id of an encoded API key, which is base64 of `id:api_key`. Never log the decoded text: it
 * holds the secret.
 */
export const getEncodedApiKeyId = (encoded: string): string | undefined => {
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  return separator > 0 ? decoded.slice(0, separator) : undefined;
};

/** The ids of the encoded API keys among `secrets`. Other secrets have none. */
export const getSecretApiKeyIds = (secrets: Record<string, string>): Set<string> =>
  new Set(
    Object.values(secrets).flatMap((secret) => {
      const keyId = getEncodedApiKeyId(secret);
      return keyId === undefined ? [] : [keyId];
    })
  );

const sourceIdsOf = (unit: UnitSources): Set<string> =>
  new Set((unit.sources ?? []).flatMap((source) => (source.id ? [source.id] : [])));

/**
 * Selects the registered keys the saved unit does not use, by the secrets it holds rather than by
 * component, so a key a secret still holds is never selected.
 */
export const isApiKeyNoLongerInUse = (
  unit: UnitSources,
  {
    previousUnit = {},
    keyIdsInUse,
    previousKeyIds,
    now = Date.now(),
  }: {
    previousUnit?: UnitSources;
    /** The key ids of the secrets the save wrote. */
    keyIdsInUse: ReadonlySet<string>;
    /** The key ids of the secrets stored before it. */
    previousKeyIds: ReadonlySet<string>;
    now?: number;
  }
): ((apiKey: UnitApiKey, registry: readonly UnitApiKey[]) => boolean) => {
  const sourceIds = sourceIdsOf(unit);
  const previousSourceIds = sourceIdsOf(previousUnit);
  // An unparseable `created_at` counts as old, so the key is not kept forever.
  const isYoungerThan = ({ created_at: createdAt }: UnitApiKey, period: number) =>
    now - Date.parse(createdAt) < period;
  // False when either date is unparseable.
  const isAtLeastAsNew = (other: UnitApiKey, apiKey: UnitApiKey) =>
    Date.parse(other.created_at) >= Date.parse(apiKey.created_at);
  return (apiKey, registry) => {
    const { key_id: keyId, component_type: componentType, component_id: componentId } = apiKey;
    if (keyIdsInUse.has(keyId)) {
      return false;
    }
    if (componentType === 'source') {
      return (
        !sourceIds.has(componentId) &&
        (previousSourceIds.has(componentId) ||
          !isYoungerThan(apiKey, PENDING_API_KEY_GRACE_PERIOD_MS))
      );
    }
    const keysOfDestination = registry.filter(
      (other) => other.component_type === 'destination' && other.component_id === componentId
    );
    if (
      keysOfDestination.some(
        (other) =>
          keyIdsInUse.has(other.key_id) &&
          isYoungerThan(other, REPLACED_API_KEY_RETIREMENT_PERIOD_MS)
      )
    ) {
      return false;
    }
    // A removed, retyped or replaced destination's key was held by the previous secrets. A key
    // older than one they held was replaced before. A save still holding it is refused at its write.
    return (
      previousKeyIds.has(keyId) ||
      keysOfDestination.some(
        (other) => previousKeyIds.has(other.key_id) && isAtLeastAsNew(other, apiKey)
      ) ||
      !isYoungerThan(apiKey, REPLACED_API_KEY_RETIREMENT_PERIOD_MS)
    );
  };
};

/**
 * Invalidates keys by id as the internal user, which may invalidate keys created by any user.
 * Resolves to the ids that are no longer active, and whether some requested keys may remain.
 */
export const invalidateUnitApiKeys = async ({
  ids,
  invalidate,
  logger,
}: {
  ids: string[];
  invalidate: InvalidateApiKeysAsInternalUser;
  logger: Logger;
}): Promise<{ revokedIds: string[]; apiKeysMayRemain: boolean }> => {
  if (ids.length === 0) {
    return { revokedIds: [], apiKeysMayRemain: false };
  }

  try {
    const result = await invalidate(ids);
    // Without security, API keys cannot authenticate, so there is nothing left to revoke.
    if (!result || result.error_count === 0) {
      return { revokedIds: ids, apiKeysMayRemain: false };
    }

    const revoked = new Set([
      ...result.invalidated_api_keys,
      ...result.previously_invalidated_api_keys,
    ]);
    logger.warn(`Failed to invalidate ${result.error_count} Streams component API key(s).`);
    return {
      revokedIds: ids.filter((id) => revoked.has(id)),
      apiKeysMayRemain: true,
    };
  } catch (error) {
    logger.error(`Failed to invalidate Streams component API keys: ${error}`);
    return { revokedIds: [], apiKeysMayRemain: true };
  }
};
