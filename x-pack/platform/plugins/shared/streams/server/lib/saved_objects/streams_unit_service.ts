/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { Logger, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ALL_SPACES_ID } from '@kbn/core-spaces-common';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import { collectUnitComponentIds, type StreamsUnit } from '@kbn/streams-schema';
import { StatusError } from '../streams/errors/status_error';
import {
  STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
  STREAMS_METADATA_REFERENCE_NAME,
  STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
  getStreamsUiMetadataSavedObjectId,
} from '../../../common/constants';
import type {
  StreamsConfigurationSavedObjectAttributes,
  StreamsUiMetadataSavedObjectAttributes,
} from './streams_configuration';
import type {
  PrepareCredentialsInput,
  PreparedCredentials,
  PrepareUnitCredentials,
  ProbeRemoteDestination,
  PublishUnitConfig,
  RemoteDestinationUnverified,
  RepublishUnitOutcome,
  StoredUnitCredential,
  UnitValidationResult,
  ValidateUnitConfig,
} from '../unit_config/types';
import {
  describeInvalidFixedIndex,
  findInvalidFixedIndices,
} from '../unit_config/fixed_index_names';
import {
  credentialReferenceName,
  selectRemoteDestinationsToProbe,
} from '../unit_config/remote_destinations_to_probe';
import {
  DRAFT_API_KEY_LEASE_MS,
  invalidateUnitApiKeys,
  isApiKeyOfRemovedComponent,
  isApiKeyOfUnitComponent,
} from '../unit_config/unit_api_keys';
import type { InvalidateApiKeysAsInternalUser, UnitApiKey } from '../unit_config/unit_api_keys';

const isNotFoundError = (error: unknown): boolean => {
  return SavedObjectsErrorHelpers.isNotFoundError(error as Error);
};

const isConflictError = (error: unknown): boolean =>
  SavedObjectsErrorHelpers.isConflictError(error as Error);

/** Attempts for writes that merge `api_keys` and retry on version conflicts. */
const MAX_WRITE_ATTEMPTS = 5;

/** The `api_keys` and version of a configuration write, for writes that must not drop keys. */
interface WrittenApiKeys {
  apiKeys: UnitApiKey[];
  promotedDraftKeyIds: Set<string>;
  writeId?: string;
  version?: string;
}

const emptyUnit = (): StreamsUnit.Configuration => ({
  sources: [],
  destinations: [],
  pipelines: [],
});

/**
 * Recording an API key before the first unit save, or rolling back a failed first publish, stores
 * a document that holds only `api_keys`: reads treat it as not stored, and it is never published.
 * A saved unit with no components is not key-only.
 */
const isKeyOnly = (attributes: StreamsConfigurationSavedObjectAttributes): boolean =>
  attributes.key_only === true;

const pruneStaleNodeMetadata = (
  metadata: StreamsUnit.UiMetadata,
  unit: StreamsUnit.Configuration
): StreamsUnit.UiMetadata => {
  const nodes = metadata.nodes;

  if (!nodes || typeof nodes !== 'object' || Array.isArray(nodes)) {
    return metadata;
  }

  const componentIds = new Set(collectUnitComponentIds(unit));
  const prunedNodes = Object.fromEntries(
    Object.entries(nodes).filter(([nodeId]) => componentIds.has(nodeId))
  );

  return {
    ...metadata,
    nodes: prunedNodes,
  };
};

const emptySecrets = (): StreamsUnit.Secrets => ({});

const MAX_REMOTE_DESTINATIONS_CHECKED_PER_SAVE = 10;

// Never log the raw endpoint, it can carry `user:pass@`.
const hostOf = (endpoint: string): string => {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return '<invalid endpoint>';
  }
};

const mergeUnitSecrets = (
  incoming: StreamsUnit.Secrets | undefined,
  existing: StreamsUnit.Secrets | undefined
): StreamsUnit.Secrets => {
  if (incoming === undefined) {
    return existing ?? emptySecrets();
  }

  return {
    ...existing,
    ...incoming,
  };
};

// Only top-level config entries of sources, processors, and destinations are scanned.
const collectCredentialReferenceNames = (unit: StreamsUnit.Configuration): Set<string> => {
  const components = [unit.sources, unit.processors, unit.destinations].flatMap((list) =>
    Array.isArray(list) ? list : []
  );
  return new Set(
    components
      .flatMap((component) => (Array.isArray(component?.config) ? component.config : []))
      .flatMap((entry) => {
        const name = credentialReferenceName(entry?.value);
        return name === undefined ? [] : [name];
      })
  );
};

const pickReferencedSecrets = (
  secrets: StreamsUnit.Secrets,
  referencedNames: Set<string>
): StreamsUnit.Secrets =>
  Object.fromEntries(Object.entries(secrets).filter(([name]) => referencedNames.has(name)));

const isSameSealed = (left: StoredUnitCredential[], right: StoredUnitCredential[]): boolean => {
  const rightByName = new Map(right.map((credential) => [credential.name, credential]));
  return (
    left.length === right.length &&
    left.every(({ name, target, ciphertext }) => {
      const other = rightByName.get(name);
      return other?.target === target && other.ciphertext === ciphertext;
    })
  );
};

export class StreamsUnitService {
  private readonly soClient: SavedObjectsClientContract;
  private readonly logger: Logger;
  private readonly publishUnit: PublishUnitConfig;
  private readonly validateUnit: ValidateUnitConfig;
  private readonly prepareCredentials?: PrepareUnitCredentials;
  private readonly encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
  private readonly canEncrypt: boolean;
  private readonly invalidateApiKeys?: InvalidateApiKeysAsInternalUser;
  private readonly probeRemoteDestination?: ProbeRemoteDestination;

  constructor({
    soClient,
    logger,
    publishUnit = async () => {},
    validateUnit = async () => ({}),
    prepareCredentials,
    encryptedSavedObjectsClient,
    canEncrypt = false,
    invalidateApiKeys,
    probeRemoteDestination,
  }: {
    soClient: SavedObjectsClientContract;
    logger: Logger;
    publishUnit?: PublishUnitConfig;
    validateUnit?: ValidateUnitConfig;
    prepareCredentials?: PrepareUnitCredentials;
    encryptedSavedObjectsClient?: EncryptedSavedObjectsClient;
    canEncrypt?: boolean;
    invalidateApiKeys?: InvalidateApiKeysAsInternalUser;
    probeRemoteDestination?: ProbeRemoteDestination;
  }) {
    this.soClient = soClient;
    this.logger = logger;
    this.publishUnit = publishUnit;
    this.validateUnit = validateUnit;
    this.prepareCredentials = prepareCredentials;
    this.encryptedSavedObjectsClient = encryptedSavedObjectsClient;
    this.canEncrypt = canEncrypt;
    this.invalidateApiKeys = invalidateApiKeys;
    this.probeRemoteDestination = probeRemoteDestination;
  }

  async getUnit(unitId: string): Promise<StreamsUnit.GetResponse> {
    const unit = await this.readUnit(unitId);
    if (!unit) {
      throw new StatusError(`Streams unit [${unitId}] not found.`, 404);
    }
    return unit;
  }

  /** Empty config when the unit has never been stored. Used by resolve-indices. */
  async getUnitOrEmpty(unitId: string): Promise<StreamsUnit.GetResponse> {
    return (await this.readUnit(unitId)) ?? { unit: emptyUnit(), ui_metadata: {} };
  }

  async listApiKeys(unitId: string): Promise<UnitApiKey[]> {
    const configuration = await this.getConfigurationSavedObject(unitId);
    return configuration?.attributes.api_keys ?? [];
  }

  /** Records a newly created component API key, storing a key-only document if the unit has none. */
  async recordApiKey(unitId: string, apiKey: UnitApiKey): Promise<void> {
    await this.retryOnConflict(async () => {
      const configuration = await this.getConfigurationSavedObject(unitId);
      if (configuration) {
        await this.updateApiKeys(configuration, [
          ...(configuration.attributes.api_keys ?? []),
          apiKey,
        ]);
        return;
      }

      if (!this.canEncrypt) {
        throw new StatusError(
          'Cannot record Streams API keys: encrypted saved objects are not configured.',
          503
        );
      }
      await this.writeKeyOnlyConfiguration({
        savedObjectId: unitId,
        unitId,
        apiKeys: [apiKey],
        overwrite: false,
      });
    });
  }

  async renewDraftApiKeys(unitId: string, apiKeyIds: string[]): Promise<string[]> {
    const requested = new Set(apiKeyIds);
    let renewed: string[] = [];
    await this.retryOnConflict(async () => {
      renewed = [];
      const configuration = await this.getConfigurationSavedObject(unitId);
      if (!configuration) {
        return;
      }
      const now = Date.now();
      let changed = false;
      const apiKeys = (configuration.attributes.api_keys ?? []).map((apiKey) => {
        const { key_id: id, draft_expires_at: expiresAt } = apiKey;
        if (!requested.has(id) || (expiresAt !== undefined && expiresAt <= now)) {
          return apiKey;
        }
        renewed.push(id);
        if (expiresAt === undefined) {
          return apiKey;
        }
        changed = true;
        return { ...apiKey, draft_expires_at: now + DRAFT_API_KEY_LEASE_MS };
      });
      if (changed) {
        await this.updateApiKeys(configuration, apiKeys);
      }
    });
    return renewed;
  }

  async releaseDraftApiKeys(unitId: string, apiKeyIds: string[]): Promise<string[]> {
    const requested = new Set(apiKeyIds);
    await this.claimAndRevokeApiKeys(
      unitId,
      () =>
        ({ key_id: id, draft_expires_at: expiresAt }) =>
          expiresAt !== undefined && requested.has(id)
    );
    const configuration = await this.getConfigurationSavedObject(unitId);
    const isSavedComponent = isApiKeyOfUnitComponent(configuration?.attributes.unit ?? {});
    return (configuration?.attributes.api_keys ?? [])
      .filter(
        (key) =>
          requested.has(key.key_id) && key.draft_expires_at === undefined && isSavedComponent(key)
      )
      .map(({ key_id: id }) => id);
  }

  async revokeStaleApiKeys(unitId: string, signal?: AbortSignal): Promise<boolean> {
    return this.claimAndRevokeApiKeys(
      unitId,
      (unit, now) => {
        const isOrphan = isApiKeyOfRemovedComponent(unit, { now });
        return (apiKey) => {
          const { draft_expires_at: expiresAt } = apiKey;
          return expiresAt === undefined ? isOrphan(apiKey) : expiresAt <= now;
        };
      },
      signal
    );
  }

  private async claimAndRevokeApiKeys(
    unitId: string,
    select: (unit: StreamsUnit.Configuration, now: number) => (apiKey: UnitApiKey) => boolean,
    signal?: AbortSignal
  ): Promise<boolean> {
    const claimedIds = new Set<string>();
    await this.retryOnConflict(async () => {
      claimedIds.clear();
      if (signal?.aborted) {
        return;
      }
      const configuration = await this.getConfigurationSavedObject(unitId);
      if (!configuration || signal?.aborted) {
        return;
      }
      const shouldRevoke = select(configuration.attributes.unit, Date.now());
      let changed = false;
      const apiKeys = (configuration.attributes.api_keys ?? []).map((apiKey) => {
        const { key_id: id, draft_expires_at: expiresAt } = apiKey;
        if (!shouldRevoke(apiKey)) {
          return apiKey;
        }
        claimedIds.add(id);
        if (expiresAt === 0) {
          return apiKey;
        }
        changed = true;
        return { ...apiKey, draft_expires_at: 0 };
      });
      if (changed) {
        // Claim each key before invalidating it so a racing save or heartbeat must re-read.
        await this.updateApiKeys(configuration, apiKeys);
      }
    });
    if (claimedIds.size === 0 || signal?.aborted) {
      return false;
    }
    const { apiKeysMayRemain } = await this.revokeApiKeys(
      unitId,
      ({ key_id: id, draft_expires_at: expiresAt }) => claimedIds.has(id) && expiresAt === 0
    );
    return apiKeysMayRemain;
  }

  /**
   * Invalidates the selected stored API keys as the internal user, then removes the revoked
   * ones from the registry. Keys that may still be active stay recorded so a later call can retry.
   */
  async revokeApiKeys(
    unitId: string,
    select: (apiKey: UnitApiKey) => boolean
  ): Promise<{ revoked: UnitApiKey[]; apiKeysMayRemain: boolean }> {
    const selected = (await this.listApiKeys(unitId)).filter(select);
    if (selected.length === 0) {
      return { revoked: [], apiKeysMayRemain: false };
    }
    if (!this.invalidateApiKeys) {
      throw new Error('StreamsUnitService requires invalidateApiKeys to revoke API keys.');
    }

    const { revokedIds, apiKeysMayRemain } = await invalidateUnitApiKeys({
      ids: selected.map(({ key_id: keyId }) => keyId),
      invalidate: this.invalidateApiKeys,
      logger: this.logger,
    });
    const revokedIdSet = new Set(revokedIds);
    if (revokedIdSet.size > 0) {
      await this.removeApiKeys(unitId, revokedIdSet);
    }

    return {
      revoked: selected.filter(({ key_id: keyId }) => revokedIdSet.has(keyId)),
      apiKeysMayRemain,
    };
  }

  async upsertUnit({
    unitId,
    unit,
    ui_metadata: uiMetadata,
    secrets,
    draftApiKeyIds = [],
    onPublished,
  }: {
    unitId: string;
    unit: StreamsUnit.Configuration;
    ui_metadata?: StreamsUnit.UiMetadata;
    secrets?: StreamsUnit.Secrets;
    draftApiKeyIds?: string[];
    /** Runs once the unit is published, before the UI metadata write. */
    onPublished?: (
      previousUnit: StreamsUnit.Configuration | undefined,
      writtenApiKeys: readonly UnitApiKey[]
    ) => Promise<void>;
  }): Promise<
    UnitValidationResult & {
      ui_metadata_not_persisted?: true;
      remote_destinations_unverified?: RemoteDestinationUnverified[];
    }
  > {
    if (!this.canEncrypt) {
      throw new StatusError(
        'Cannot store Streams unit credentials: encrypted saved objects are not configured.',
        503
      );
    }

    const referencedNames = collectCredentialReferenceNames(unit);
    const unreferencedNames = Object.keys(secrets ?? {}).filter(
      (name) => !referencedNames.has(name)
    );
    if (unreferencedNames.length > 0) {
      throw new StatusError(
        `Streams unit secrets must be referenced by a { credential: <name> } config value: ${unreferencedNames.join(
          ', '
        )}`,
        400
      );
    }

    const existingConfiguration = await this.getDecryptedConfigurationSavedObject(unitId);
    const previousSecrets = existingConfiguration?.attributes.secrets ?? emptySecrets();
    // GET omits secrets, and the UI only sends newly entered ones. Merge
    // those secrets with the stored secrets, do not replace them. Stored
    // secrets of deleted nodes are dropped.
    const secretsToStore = pickReferencedSecrets(
      mergeUnitSecrets(secrets, previousSecrets),
      referencedNames
    );

    // `in` would see Object.prototype keys such as `constructor`, which are valid identifiers.
    const unresolvedNames = [...referencedNames]
      .filter((name) => !Object.hasOwn(secretsToStore, name))
      .sort();
    if (unresolvedNames.length > 0) {
      throw new StatusError(
        `Streams unit references credentials that have no secret: ${unresolvedNames.join(', ')}`,
        400
      );
    }

    const invalidFixedIndices = findInvalidFixedIndices({
      unit,
      previousUnit: existingConfiguration?.attributes.unit,
    });
    if (invalidFixedIndices.length > 0) {
      throw new StatusError(invalidFixedIndices.map(describeInvalidFixedIndex).join(' '), 400);
    }

    const remoteDestinationsUnverified = await this.checkRemoteDestinations({
      unit,
      secrets: secretsToStore,
      previousUnit: existingConfiguration?.attributes.unit,
      previousSecrets,
    });
    const unverified =
      remoteDestinationsUnverified.length > 0
        ? { remote_destinations_unverified: remoteDestinationsUnverified }
        : {};

    const { credentials, sealed } = await this.prepareUnitCredentials({
      secrets: secretsToStore,
      previous: {
        secrets: previousSecrets,
        sealed: existingConfiguration?.attributes.sealed_credentials ?? [],
      },
    });

    // Validate before any write, with the same credentials the publish sends.
    const validation = await this.validateUnit({ unit, credentials });

    // Always overwrite the full document. Partial `soClient.update` must not touch
    // `secrets`, `unit_id` or `sealed_credentials` (ESO encrypted / AAD attributes).
    // A conflict means keys were recorded meanwhile: re-read so they are kept.
    const requestedDraftKeyIds = new Set(draftApiKeyIds);
    const isOnUnit = isApiKeyOfUnitComponent(unit);
    const componentKey = ({ component_type: type, component_id: id }: UnitApiKey) =>
      `${type}:${id}`;
    let written: WrittenApiKeys = {
      apiKeys: [],
      promotedDraftKeyIds: new Set(),
    };
    await this.retryOnConflict(async (attempt) => {
      const current =
        attempt === 1 && requestedDraftKeyIds.size === 0
          ? existingConfiguration
          : await this.getConfigurationSavedObject(unitId);
      const previousKeys = current?.attributes.api_keys ?? [];
      const now = Date.now();
      const isOnPreviousUnit = isApiKeyOfUnitComponent(current?.attributes.unit ?? {});
      const componentsWithKeys = new Set(
        previousKeys
          .filter((apiKey) => {
            const { key_id: keyId, draft_expires_at: expiresAt } = apiKey;
            return expiresAt === undefined
              ? requestedDraftKeyIds.has(keyId) || isOnPreviousUnit(apiKey)
              : expiresAt > now && requestedDraftKeyIds.has(keyId);
          })
          .map(componentKey)
      );
      const promotedDraftKeyIds = new Set<string>();
      const readyKeyIds = new Set<string>();
      const apiKeys = previousKeys.map((apiKey) => {
        const { draft_expires_at: expiresAt, ...activeKey } = apiKey;
        if (!isOnUnit(apiKey)) {
          return apiKey;
        }
        const { key_id: keyId, component_type: componentType } = apiKey;
        if (expiresAt === undefined) {
          readyKeyIds.add(keyId);
          return apiKey;
        }
        const expired = expiresAt <= now;
        if (!requestedDraftKeyIds.has(keyId)) {
          // A lost mint response can leave another pending key for the same component.
          if (
            componentsWithKeys.has(componentKey(apiKey)) ||
            (componentType === 'source' && expired)
          ) {
            return apiKey;
          }
          throw new StatusError(
            'Save must include the API keys for draft Streams components.',
            409
          );
        }
        if (expired) {
          return apiKey;
        }
        readyKeyIds.add(keyId);
        promotedDraftKeyIds.add(keyId);
        return activeKey;
      });
      if ([...requestedDraftKeyIds].some((id) => !readyKeyIds.has(id))) {
        throw new StatusError('A draft Streams API key expired or was revoked.', 409);
      }
      // A full write must supersede an in-flight draft publication, unlike a registry update.
      const writeId =
        requestedDraftKeyIds.size || current?.attributes.write_id ? randomUUID() : undefined;
      const version = await this.writeConfiguration({
        savedObjectId: unitId,
        writeId,
        unitId,
        unit,
        secrets: secretsToStore,
        sealedCredentials: sealed,
        apiKeys,
        overwrite: Boolean(current),
        version: current?.version,
      });
      written = { apiKeys, promotedDraftKeyIds, version, writeId };
    });

    try {
      await this.publishUnit({ unitId, unit, credentials });
    } catch (error) {
      this.logger.error(`Failed to publish Streams unit [${unitId}]: ${error}`);
      await this.rollbackConfiguration(existingConfiguration, unitId, written).catch(
        (rollbackError) => {
          this.logger.error(
            `Failed to roll back Streams unit [${unitId}] after publish failure: ${rollbackError}`
          );
        }
      );
      throw error;
    }

    await onPublished?.(existingConfiguration?.attributes.unit, written.apiKeys);

    const metadataToWrite =
      uiMetadata !== undefined
        ? uiMetadata
        : ((await this.getUiMetadataSavedObject(unitId))?.attributes.metadata ?? {});

    try {
      await this.writeUiMetadata({
        configurationSavedObjectId: unitId,
        metadata: pruneStaleNodeMetadata(metadataToWrite, unit),
      });
    } catch (error) {
      // The unit is already stored and published. Fail the metadata write
      // in-band so the PUT can still acknowledge the live configuration.
      this.logger.error(`Failed to persist Streams unit UI metadata [${unitId}]: ${error}`);
      return { ...validation, ui_metadata_not_persisted: true, ...unverified };
    }

    return { ...validation, ...unverified };
  }

  private async checkRemoteDestinations(
    params: Parameters<typeof selectRemoteDestinationsToProbe>[0]
  ): Promise<RemoteDestinationUnverified[]> {
    const probe = this.probeRemoteDestination;
    if (!probe) {
      return [];
    }

    const toProbe = selectRemoteDestinationsToProbe(params);
    // The unit is not validated yet, so cap how many hosts one PUT can reach.
    if (toProbe.length > MAX_REMOTE_DESTINATIONS_CHECKED_PER_SAVE) {
      throw new StatusError(
        `At most ${MAX_REMOTE_DESTINATIONS_CHECKED_PER_SAVE} new or changed remote Elasticsearch destinations can be checked in one save.`,
        400
      );
    }

    const results = await Promise.all(
      toProbe.map(async ({ id, endpoint, apiKey }) => ({
        id,
        host: hostOf(endpoint),
        result: await probe({ endpoint, apiKey }),
      }))
    );

    const rejectedMessages = results.flatMap(({ id, host, result }) => {
      if (result.outcome !== 'rejected') {
        return [];
      }
      const status = result.status !== undefined ? `: HTTP ${result.status}` : '';
      this.logger.info(`Rejected remote Elasticsearch destination [${id}] at ${host}${status}`);
      return [result.message];
    });
    if (rejectedMessages.length > 0) {
      throw new StatusError(rejectedMessages.join(' '), 400);
    }

    return results.flatMap(({ id, host, result }) => {
      if (result.outcome !== 'unverified') {
        return [];
      }
      const { reason, status } = result;
      this.logger.warn(
        `Could not verify remote Elasticsearch destination [${id}] at ${host}: ${reason}${
          status !== undefined ? ` HTTP ${status}` : ''
        }`
      );
      return [{ destination_id: id, host, reason, ...(status !== undefined ? { status } : {}) }];
    });
  }

  async listUnitIds(signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted) {
      return [];
    }
    const finder = this.soClient.createPointInTimeFinder<StreamsConfigurationSavedObjectAttributes>(
      {
        type: STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
        namespaces: [ALL_SPACES_ID],
        perPage: 100,
      }
    );
    const ids: string[] = [];
    try {
      for await (const { saved_objects: savedObjects } of finder.find()) {
        if (signal?.aborted) {
          break;
        }
        ids.push(...savedObjects.map(({ id }) => id));
      }
    } finally {
      await finder.close();
    }
    return ids;
  }

  async republishUnit(unitId: string, signal?: AbortSignal): Promise<RepublishUnitOutcome> {
    const stored = await this.getDecryptedConfigurationSavedObject(unitId);
    if (!stored || isKeyOnly(stored.attributes)) {
      return 'not_found';
    }

    const {
      unit,
      secrets,
      sealed_credentials: storedSealed = [],
      api_keys: apiKeys = [],
    } = stored.attributes;
    const { credentials, sealed } = await this.prepareUnitCredentials({
      secrets,
      previous: { secrets, sealed: storedSealed },
    });
    const resealed = !isSameSealed(sealed, storedSealed);

    let committedVersion = stored.version;
    if (resealed) {
      if (signal?.aborted) {
        return 'aborted';
      }
      await this.validateUnit({ unit, credentials, signal });
      if (signal?.aborted) {
        return 'aborted';
      }
      try {
        committedVersion = await this.writeConfiguration({
          savedObjectId: unitId,
          unitId,
          unit,
          secrets,
          sealedCredentials: sealed,
          apiKeys,
          overwrite: true,
          version: stored.version,
          writeId: stored.attributes.write_id,
        });
      } catch (error) {
        if (SavedObjectsErrorHelpers.isConflictError(error as Error)) {
          return 'conflict';
        }
        throw error;
      }
    }

    // A timed-out run must not PUT alongside the run task manager starts next. A re-seal write
    // stays: the next run reuses those blobs, so a PUT that did land does not roll the collector twice.
    if (signal?.aborted) {
      return 'aborted';
    }

    const current = await this.getConfigurationSavedObject(unitId);
    if (current?.version !== committedVersion) {
      return 'conflict';
    }
    if (signal?.aborted) {
      return 'aborted';
    }

    await this.publishUnit({ unitId, unit, credentials, signal });

    return resealed ? 'resealed' : 'republished';
  }

  private async prepareUnitCredentials(
    input: PrepareCredentialsInput
  ): Promise<PreparedCredentials> {
    const names = Object.keys(input.secrets).sort();
    if (names.length === 0) {
      return { credentials: [], sealed: [] };
    }

    // Publishing without the sidecar would ship a unit that names credentials the collector never gets.
    if (!this.prepareCredentials) {
      throw new StatusError(
        'Cannot publish Streams unit credentials: xpack.streams.encryptionKey.path is not configured.',
        503
      );
    }

    const prepared = await this.prepareCredentials(input);
    const credentialNames = prepared.credentials.map(({ name }) => name).sort();
    if (
      credentialNames.length !== names.length ||
      names.some((name, index) => name !== credentialNames[index])
    ) {
      throw new StatusError(
        'Cannot publish Streams unit credentials: encryption did not return one ciphertext per secret.',
        500
      );
    }

    return prepared;
  }

  async resetUnit(unitId: string): Promise<void> {
    const configuration = await this.getConfigurationSavedObject(unitId);

    if (!configuration) {
      return;
    }

    await this.deleteSavedObject(
      STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
      getStreamsUiMetadataSavedObjectId(configuration.id)
    );
    await this.deleteSavedObject(STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE, configuration.id);
  }

  private async readUnit(unitId: string): Promise<StreamsUnit.GetResponse | undefined> {
    const configuration = await this.getConfigurationSavedObject(unitId);
    if (!configuration || isKeyOnly(configuration.attributes)) {
      return undefined;
    }

    const uiMetadata = await this.getUiMetadataSavedObject(configuration.id);

    return {
      unit: configuration.attributes.unit,
      ui_metadata: uiMetadata?.attributes.metadata ?? {},
    };
  }

  private async getConfigurationSavedObject(
    unitId: string
  ): Promise<SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined> {
    try {
      return await this.soClient.get<StreamsConfigurationSavedObjectAttributes>(
        STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
        unitId
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async getDecryptedConfigurationSavedObject(
    unitId: string
  ): Promise<SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined> {
    try {
      if (this.encryptedSavedObjectsClient) {
        return await this.encryptedSavedObjectsClient.getDecryptedAsInternalUser<StreamsConfigurationSavedObjectAttributes>(
          STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
          unitId,
          { namespace: this.soClient.getCurrentNamespace() }
        );
      }

      return await this.getConfigurationSavedObject(unitId);
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async getUiMetadataSavedObject(
    configurationSavedObjectId: string
  ): Promise<SavedObject<StreamsUiMetadataSavedObjectAttributes> | undefined> {
    try {
      return await this.soClient.get<StreamsUiMetadataSavedObjectAttributes>(
        STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
        getStreamsUiMetadataSavedObjectId(configurationSavedObjectId)
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  private async writeConfiguration({
    savedObjectId,
    unitId,
    unit,
    secrets,
    sealedCredentials,
    apiKeys,
    keyOnly,
    overwrite,
    version,
    writeId,
  }: {
    savedObjectId: string;
    unitId: string;
    unit: StreamsUnit.Configuration;
    secrets: StreamsUnit.Secrets;
    sealedCredentials: StoredUnitCredential[];
    apiKeys: UnitApiKey[];
    keyOnly?: true;
    /** Without overwrite, the write fails with 409 if the document already exists. */
    overwrite: boolean;
    /** When set, the write fails with 409 if the document changed since that version. */
    version?: string;
    writeId?: string;
  }): Promise<string | undefined> {
    const written = await this.soClient.create<StreamsConfigurationSavedObjectAttributes>(
      STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
      {
        unit_id: unitId,
        unit,
        secrets,
        sealed_credentials: sealedCredentials,
        api_keys: apiKeys,
        ...(writeId ? { write_id: writeId } : {}),
        ...(keyOnly ? { key_only: keyOnly } : {}),
      },
      {
        id: savedObjectId,
        overwrite,
        ...(version ? { version } : {}),
        // One unit per cluster (distributor `/v1/units/default`). Share to all
        // spaces so they see the same document instead of colliding on the id.
        initialNamespaces: [ALL_SPACES_ID],
        references: [
          {
            name: STREAMS_METADATA_REFERENCE_NAME,
            type: STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
            id: getStreamsUiMetadataSavedObjectId(savedObjectId),
          },
        ],
      }
    );
    return written.version;
  }

  private async writeKeyOnlyConfiguration({
    savedObjectId,
    unitId,
    apiKeys,
    overwrite,
    version,
  }: {
    savedObjectId: string;
    unitId: string;
    apiKeys: UnitApiKey[];
    overwrite: boolean;
    version?: string;
  }): Promise<void> {
    await this.writeConfiguration({
      savedObjectId,
      unitId,
      unit: emptyUnit(),
      secrets: emptySecrets(),
      sealedCredentials: [],
      apiKeys,
      keyOnly: true,
      overwrite,
      version,
    });
  }

  private async writeUiMetadata({
    configurationSavedObjectId,
    metadata,
  }: {
    configurationSavedObjectId: string;
    metadata: StreamsUnit.UiMetadata;
  }): Promise<void> {
    await this.soClient.create<StreamsUiMetadataSavedObjectAttributes>(
      STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
      { metadata },
      {
        id: getStreamsUiMetadataSavedObjectId(configurationSavedObjectId),
        overwrite: true,
        initialNamespaces: [ALL_SPACES_ID],
      }
    );
  }

  private async deleteSavedObject(type: string, id: string): Promise<void> {
    try {
      // Shared to all spaces (`*`); force is required to delete multi-namespace objects.
      await this.soClient.delete(type, id, { force: true });
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }
  }

  /** Restores the configuration from before a failed publish, keeping keys recorded since. */
  private async rollbackConfiguration(
    previousConfiguration: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined,
    configurationSavedObjectId: string,
    written: WrittenApiKeys
  ): Promise<void> {
    await this.retryOnConflict(async (attempt) => {
      // A conflict means keys were recorded after the write: re-read so they are kept.
      const current =
        attempt === 1
          ? written
          : await this.getConfigurationSavedObject(configurationSavedObjectId).then(
              (configuration) =>
                configuration && {
                  apiKeys: configuration.attributes.api_keys ?? [],
                  version: configuration.version,
                  writeId: configuration.attributes.write_id,
                }
            );
      if (!current || current.writeId !== written.writeId) {
        return;
      }
      const renewedDraftExpiration = Date.now() + DRAFT_API_KEY_LEASE_MS;
      const apiKeys = current.apiKeys.map((apiKey) =>
        written.promotedDraftKeyIds.has(apiKey.key_id)
          ? { ...apiKey, draft_expires_at: renewedDraftExpiration }
          : apiKey
      );

      if (previousConfiguration) {
        await this.soClient.create<StreamsConfigurationSavedObjectAttributes>(
          STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
          { ...previousConfiguration.attributes, api_keys: apiKeys },
          {
            id: previousConfiguration.id,
            overwrite: true,
            ...(current.version ? { version: current.version } : {}),
            initialNamespaces: [ALL_SPACES_ID],
            references: previousConfiguration.references,
          }
        );
        return;
      }

      // Not deleted: deletes cannot be version-checked, so a key recorded meanwhile would be lost.
      await this.writeKeyOnlyConfiguration({
        savedObjectId: configurationSavedObjectId,
        unitId: configurationSavedObjectId,
        apiKeys,
        overwrite: true,
        version: current.version,
      });
    });
  }

  /** Partial update: `api_keys` is neither encrypted nor in AAD, so it is safe to update alone. */
  private async updateApiKeys(
    configuration: SavedObject<StreamsConfigurationSavedObjectAttributes>,
    apiKeys: UnitApiKey[]
  ): Promise<void> {
    await this.soClient.update<StreamsConfigurationSavedObjectAttributes>(
      STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
      configuration.id,
      { api_keys: apiKeys },
      { version: configuration.version }
    );
  }

  private async removeApiKeys(unitId: string, keyIds: Set<string>): Promise<void> {
    await this.retryOnConflict(async () => {
      const configuration = await this.getConfigurationSavedObject(unitId);
      const apiKeys = configuration?.attributes.api_keys ?? [];
      if (!configuration || !apiKeys.some(({ key_id: keyId }) => keyIds.has(keyId))) {
        return;
      }
      await this.updateApiKeys(
        configuration,
        apiKeys.filter(({ key_id: keyId }) => !keyIds.has(keyId))
      );
    });
  }

  private async retryOnConflict(write: (attempt: number) => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await write(attempt);
        return;
      } catch (error) {
        if (!isConflictError(error) || attempt >= MAX_WRITE_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
