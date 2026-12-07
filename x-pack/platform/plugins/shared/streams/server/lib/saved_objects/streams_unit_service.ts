/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObject, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ALL_SPACES_ID } from '@kbn/core-spaces-common';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import { v4 as uuidv4 } from 'uuid';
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
  findRemoteDestinationsReusingStoredKey,
  selectRemoteDestinationsToProbe,
} from '../unit_config/remote_destinations_to_probe';
import { invalidateUnitApiKeys } from '../unit_config/unit_api_keys';
import { getUnitValidationDiagnostics } from '../unit_config/validation_verdict';
import type { InvalidateApiKeysAsInternalUser, UnitApiKey } from '../unit_config/unit_api_keys';

const isNotFoundError = (error: unknown): boolean => {
  return SavedObjectsErrorHelpers.isNotFoundError(error as Error);
};

const isConflictError = (error: unknown): boolean =>
  SavedObjectsErrorHelpers.isConflictError(error as Error);

/** Attempts for writes that merge `api_keys` and retry on version conflicts. */
const MAX_WRITE_ATTEMPTS = 5;

type OverwrittenSources = Pick<
  StreamsConfigurationSavedObjectAttributes,
  'unit' | 'source_creation_ids'
>;

/** The `api_keys` and version of a configuration write, for writes that must not drop keys. */
interface WrittenApiKeys {
  apiKeys: UnitApiKey[];
  version?: string;
  sources?: OverwrittenSources;
}

const overwrittenSourcesOf = (
  current: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined
): OverwrittenSources | undefined =>
  current && !isKeyOnly(current.attributes) ? current.attributes : undefined;

/** What the stored configuration document says about itself. It is not part of the unit API. */
interface StoredUnitMetadata {
  /**
   * When the distributor first accepted the unit. Every later write keeps it. A unit stored before
   * the attribute existed has the time of its last full write instead.
   */
  first_published_at?: string;
}

export type StoredUnit = StreamsUnit.GetResponse & { metadata: StoredUnitMetadata };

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

/**
 * Sources the overwritten document has keep their creation id, others get a new one, even when
 * written back from an old GET response. `added` holds the ids of the sources this write adds.
 */
const assignSourceCreationIds = (
  unit: StreamsUnit.Configuration,
  stored: OverwrittenSources | undefined
): { ids: StreamsUnit.SourceCreationIds; added: StreamsUnit.SourceCreationIds } => {
  const storedSourceIds = new Set((stored?.unit.sources ?? []).map(({ id }) => String(id)));
  const storedIds = stored?.source_creation_ids ?? {};
  const sources = Array.isArray(unit.sources) ? unit.sources : [];
  const ids: StreamsUnit.SourceCreationIds = {};
  const added: StreamsUnit.SourceCreationIds = {};
  for (const { id } of sources) {
    const storedId = Object.hasOwn(storedIds, id) ? storedIds[id] : undefined;
    ids[id] = storedSourceIds.has(id) && storedId ? storedId : uuidv4();
    // A stored source without an id (written before ids existed) is not one this write adds.
    if (!storedSourceIds.has(id)) {
      added[id] = ids[id];
    }
  }
  return { ids, added };
};

const emptySecrets = (): StreamsUnit.Secrets => ({});

const unverifiedField = (
  remoteDestinationsUnverified: RemoteDestinationUnverified[]
): { remote_destinations_unverified?: RemoteDestinationUnverified[] } =>
  remoteDestinationsUnverified.length > 0
    ? { remote_destinations_unverified: remoteDestinationsUnverified }
    : {};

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

  async getUnit(unitId: string): Promise<StoredUnit> {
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
    onPublished,
  }: {
    unitId: string;
    unit: StreamsUnit.Configuration;
    ui_metadata?: StreamsUnit.UiMetadata;
    secrets?: StreamsUnit.Secrets;
    /** Runs once the unit is published, before the UI metadata write. */
    onPublished?: (previousUnit: StreamsUnit.Configuration | undefined) => Promise<void>;
  }): Promise<
    UnitValidationResult & {
      added_source_creation_ids: StreamsUnit.SourceCreationIds;
      ui_metadata_not_persisted?: true;
      remote_destinations_unverified?: RemoteDestinationUnverified[];
    }
  > {
    const {
      existingConfiguration,
      secretsToStore,
      credentials,
      sealed,
      remoteDestinationsUnverified,
    } = await this.prepareUpsert({ unitId, unit, secrets });
    const unverified = unverifiedField(remoteDestinationsUnverified);

    // Validate before any write, with the same credentials the publish sends.
    const validation = await this.validateUnit({ unit, credentials });

    // Always overwrite the full document. Partial `soClient.update` must not touch
    // `secrets`, `unit_id` or `sealed_credentials` (ESO encrypted / AAD attributes).
    // A conflict means keys were recorded meanwhile: re-read so they are kept.
    let written: WrittenApiKeys = { apiKeys: [] };
    let addedSourceCreationIds: StreamsUnit.SourceCreationIds = {};
    await this.retryOnConflict(async (attempt) => {
      const current =
        attempt === 1 ? existingConfiguration : await this.getConfigurationSavedObject(unitId);
      const apiKeys = current?.attributes.api_keys ?? [];
      // Assigned against the document this attempt overwrites, never read from the request.
      const { ids, added } = assignSourceCreationIds(unit, overwrittenSourcesOf(current));
      const version = await this.writeConfiguration({
        savedObjectId: unitId,
        unitId,
        unit,
        secrets: secretsToStore,
        sealedCredentials: sealed,
        apiKeys,
        sourceCreationIds: ids,
        // A full write drops attributes it does not carry. The first publish stamps the time after it succeeds.
        firstPublishedAt: current?.attributes.first_published_at,
        overwrite: Boolean(current),
        version: current?.version,
      });
      written = { apiKeys, version, sources: { unit, source_creation_ids: ids } };
      addedSourceCreationIds = added;
    });
    const created = { added_source_creation_ids: addedSourceCreationIds };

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

    await this.stampFirstPublishedAt(unitId);

    await onPublished?.(existingConfiguration?.attributes.unit);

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
      return { ...validation, ...created, ui_metadata_not_persisted: true, ...unverified };
    }

    return { ...validation, ...created, ...unverified };
  }

  /** Runs the checks and the validation of `upsertUnit` without writing or publishing anything. */
  async validateUpsert({
    unitId,
    unit,
    secrets,
    signal,
  }: {
    unitId: string;
    unit: StreamsUnit.Configuration;
    secrets?: StreamsUnit.Secrets;
    signal?: AbortSignal;
  }): Promise<StreamsUnit.ValidateResponse> {
    const { credentials, remoteDestinationsUnverified } = await this.prepareUpsert({
      unitId,
      unit,
      secrets,
    });
    const unverified = unverifiedField(remoteDestinationsUnverified);

    try {
      const { diagnostics = [] } = await this.validateUnit({
        unit,
        credentials,
        ...(signal ? { signal } : {}),
      });
      return { valid: true, diagnostics, ...unverified };
    } catch (error) {
      const diagnostics = getUnitValidationDiagnostics(error);
      if (!diagnostics) {
        throw error;
      }
      return { valid: false, diagnostics, ...unverified };
    }
  }

  /** The checks a save runs before validating, and the credentials it validates and publishes with. */
  private async prepareUpsert({
    unitId,
    unit,
    secrets,
  }: {
    unitId: string;
    unit: StreamsUnit.Configuration;
    secrets?: StreamsUnit.Secrets;
  }): Promise<
    PreparedCredentials & {
      existingConfiguration: SavedObject<StreamsConfigurationSavedObjectAttributes> | undefined;
      secretsToStore: StreamsUnit.Secrets;
      remoteDestinationsUnverified: RemoteDestinationUnverified[];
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

    const reusedKeyIds = findRemoteDestinationsReusingStoredKey({
      unit,
      suppliedSecrets: secrets ?? {},
      previousUnit: existingConfiguration?.attributes.unit,
    });
    if (reusedKeyIds.length > 0) {
      throw new StatusError(
        `Enter the API key again for remote Elasticsearch destinations: ${reusedKeyIds.join(
          ', '
        )}. A saved key is only sent to the cluster it was entered for.`,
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

    const { credentials, sealed } = await this.prepareUnitCredentials({
      secrets: secretsToStore,
      previous: {
        secrets: previousSecrets,
        sealed: existingConfiguration?.attributes.sealed_credentials ?? [],
      },
    });

    return {
      existingConfiguration,
      secretsToStore,
      credentials,
      sealed,
      remoteDestinationsUnverified,
    };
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

  async listUnitIds(): Promise<string[]> {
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
      source_creation_ids: sourceCreationIds,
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
          sourceCreationIds,
          firstPublishedAt: stored.attributes.first_published_at,
          overwrite: true,
          version: stored.version,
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

  private async readUnit(unitId: string): Promise<StoredUnit | undefined> {
    const configuration = await this.getConfigurationSavedObject(unitId);
    if (!configuration || isKeyOnly(configuration.attributes)) {
      return undefined;
    }

    const uiMetadata = await this.getUiMetadataSavedObject(configuration.id);
    const {
      unit,
      source_creation_ids: sourceCreationIds,
      first_published_at: firstPublishedAt,
    } = configuration.attributes;

    return {
      unit,
      ui_metadata: uiMetadata?.attributes.metadata ?? {},
      ...(sourceCreationIds ? { source_creation_ids: sourceCreationIds } : {}),
      metadata: { first_published_at: firstPublishedAt },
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
    sourceCreationIds,
    firstPublishedAt,
    keyOnly,
    overwrite,
    version,
  }: {
    savedObjectId: string;
    unitId: string;
    unit: StreamsUnit.Configuration;
    secrets: StreamsUnit.Secrets;
    sealedCredentials: StoredUnitCredential[];
    apiKeys: UnitApiKey[];
    sourceCreationIds?: StreamsUnit.SourceCreationIds;
    /** Absent on a key-only document, which is not a unit that was published. */
    firstPublishedAt?: string;
    keyOnly?: true;
    /** Without overwrite, the write fails with 409 if the document already exists. */
    overwrite: boolean;
    /** When set, the write fails with 409 if the document changed since that version. */
    version?: string;
  }): Promise<string | undefined> {
    const written = await this.soClient.create<StreamsConfigurationSavedObjectAttributes>(
      STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
      {
        unit_id: unitId,
        unit,
        secrets,
        sealed_credentials: sealedCredentials,
        api_keys: apiKeys,
        ...(sourceCreationIds ? { source_creation_ids: sourceCreationIds } : {}),
        ...(firstPublishedAt ? { first_published_at: firstPublishedAt } : {}),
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
      const current: WrittenApiKeys | undefined =
        attempt === 1
          ? written
          : await this.getConfigurationSavedObject(configurationSavedObjectId).then(
              (configuration) =>
                configuration && {
                  apiKeys: configuration.attributes.api_keys ?? [],
                  version: configuration.version,
                  sources: overwrittenSourcesOf(configuration),
                }
            );
      if (!current) {
        return;
      }
      const { apiKeys } = current;

      if (previousConfiguration) {
        // Ids are assigned against the document this write overwrites, never taken from the snapshot,
        // which may predate another client deleting and creating a source again.
        const { source_creation_ids: _snapshotIds, ...previous } = previousConfiguration.attributes;
        const sourceCreationIds = isKeyOnly(previousConfiguration.attributes)
          ? undefined
          : assignSourceCreationIds(previous.unit, current.sources).ids;
        await this.soClient.create<StreamsConfigurationSavedObjectAttributes>(
          STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
          {
            ...previous,
            api_keys: apiKeys,
            ...(sourceCreationIds ? { source_creation_ids: sourceCreationIds } : {}),
          },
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

  /**
   * Records when the distributor first accepted the unit, if the stored unit has no such time. It is
   * a partial update: the attribute is neither encrypted nor in AAD. The unit is already published,
   * so a failure is logged and not thrown. The next save stamps it.
   */
  private async stampFirstPublishedAt(unitId: string): Promise<void> {
    try {
      await this.retryOnConflict(async () => {
        const configuration = await this.getConfigurationSavedObject(unitId);
        if (!configuration || configuration.attributes.first_published_at) {
          return;
        }
        await this.soClient.update<StreamsConfigurationSavedObjectAttributes>(
          STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
          configuration.id,
          { first_published_at: new Date().toISOString() },
          { version: configuration.version }
        );
      });
    } catch (error) {
      this.logger.error(
        `Failed to record when Streams unit [${unitId}] was first published: ${error}`
      );
    }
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
