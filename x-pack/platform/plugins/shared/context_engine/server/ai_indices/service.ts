/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import pRetry from 'p-retry';
import {
  AI_INDEX_DATA_STREAM_PREFIX as DATA_STREAM_PREFIX,
  AI_INDEX_INDEX_PREFIX as INDEX_PREFIX,
  MAX_AI_INDEX_AUTOMATIONS,
  MAX_AI_INDICES,
} from '../../common/constants';
import type {
  AiIndexDest,
  AiIndexFeedbackAnalysis,
  AiIndexItem,
  AiIndexProperties,
} from '../../common/http_api/ai_indices';
import type { AiIndexDreamingConfig } from '../../common/dreaming';
import { isIndexPattern } from '../../common/ai_index_dest';
import { AI_INDEX_ID_PATTERN } from '../../common/validation';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexManagedError,
  AiIndexNotFoundError,
  AiIndexIdConflictError,
  AiIndexAlreadyExistsError,
} from './errors';
import type {
  AiIndexRecord,
  AiIndexRecordProperties,
  AiIndexRegistryClient,
} from './registry_client';
import { createAiIndexRegistryClient, toRecordProperties } from './registry_client';
import { buildTraceQueries } from './trace_queries';

const toAiIndexItem = (document: AiIndexRecord): AiIndexItem => ({
  id: document.id,
  ...(document.description !== undefined && { description: document.description }),
  ...(document.feedback_analysis !== undefined && {
    feedback_analysis: document.feedback_analysis,
  }),
  ...(document.dreaming !== undefined && { dreaming: document.dreaming }),
  ...(document.memory_enabled !== undefined && { memory_enabled: document.memory_enabled }),
  managed: document.managed,
  dest: document.dest,
  automations: document.automations,
  sources: document.sources,
  traces: buildTraceQueries(document.traces, document.space),
  date_created: document.date_created,
  date_modified: document.date_modified,
});

/** Some fields need to be read from config (registration object), and some from storage. */
const mergeManagedAiIndex = (
  registration: AiIndexProperties,
  document: AiIndexRecord
): AiIndexRecord => ({
  ...document,
  dest: registration.dest,
  memory_enabled: registration.memory_enabled,
});

const withoutIgnoredProperties = ({
  memory_enabled: _memoryEnabled,
  ...properties
}: AiIndexProperties): AiIndexProperties => properties;

const keptFields = (
  existing: AiIndexRecord | undefined
): Pick<AiIndexRecord, 'dreaming' | 'memory_enabled'> => ({
  ...(existing?.dreaming !== undefined && { dreaming: existing.dreaming }),
  ...(existing?.memory_enabled !== undefined && { memory_enabled: existing.memory_enabled }),
});

const ADD_AUTOMATION_CONFLICT_RETRIES = 2;

export interface AiIndexSpendTarget {
  id: string;
  automationWorkflowIds: string[];
}

export interface AiIndexManagedBootstrap {
  isManaged: (id: string) => boolean;
  getManagedIds: () => string[];
  getRegistration: (id: string) => AiIndexProperties | undefined;
  ensure: (id: string, spaceId: string) => Promise<boolean>;
}

type AiIndexAutomationTarget = Pick<AiIndexRecord, 'managed' | 'automations'>;

const assertAiIndexAcceptsAutomation = (
  aiIndexId: string,
  index: AiIndexAutomationTarget,
  automation?: { type: 'workflow'; value: string }
): { alreadyAttached: boolean } => {
  if (index.managed) {
    throw new AiIndexManagedError(aiIndexId);
  }

  const alreadyAttached =
    automation !== undefined &&
    index.automations.some(
      (entry) => entry.type === automation.type && entry.value === automation.value
    );

  if (!alreadyAttached && index.automations.length >= MAX_AI_INDEX_AUTOMATIONS) {
    throw new Error(
      `AI index "${aiIndexId}" already has the maximum number of automations (${MAX_AI_INDEX_AUTOMATIONS}).`
    );
  }

  return { alreadyAttached };
};

/**
 * Manages the AI index registry through the Elasticsearch AI index registry
 * APIs, which own the records. Reads and writes go through the internal user;
 * access is enforced at the API layer.
 */
export class AiIndexService {
  private readonly esClient: ElasticsearchClient;
  private readonly registryClient: AiIndexRegistryClient;
  private readonly managedBootstrap?: AiIndexManagedBootstrap;
  private readonly getSpaceIds: () => Promise<string[]>;
  private readonly logger: Logger;

  constructor({
    esClient,
    logger,
    managedBootstrap,
    getSpaceIds,
  }: {
    esClient: ElasticsearchClient;
    logger: Logger;
    managedBootstrap?: AiIndexManagedBootstrap;
    getSpaceIds: () => Promise<string[]>;
  }) {
    this.esClient = esClient;
    this.registryClient = createAiIndexRegistryClient(esClient);
    this.managedBootstrap = managedBootstrap;
    this.getSpaceIds = getSpaceIds;
    this.logger = logger;
  }

  /** Creates a new AI index. Duplicate ids throw {@link AiIndexAlreadyExistsError}. */
  async create(aiIndexId: string, spaceId: string, properties: AiIndexProperties): Promise<void> {
    if (this.managedBootstrap?.isManaged(aiIndexId)) {
      throw new AiIndexManagedError(aiIndexId);
    }
    await this.assertValidDest(properties.dest);

    try {
      await this.writeRecord(
        aiIndexId,
        spaceId,
        { ...withoutIgnoredProperties(properties), managed: false },
        { create: true }
      );
    } catch (error) {
      if (error instanceof AiIndexConflictError) {
        throw new AiIndexAlreadyExistsError(aiIndexId);
      }
      throw error;
    }
  }

  /**
   * Creates or fully replaces an AI index; Elasticsearch preserves `date_created`
   * on update. Managed entries (registered by a plugin at startup) are immutable
   * via this method.
   */
  async put(
    aiIndexId: string,
    spaceId: string,
    properties: AiIndexProperties
  ): Promise<'created' | 'updated'> {
    await this.assertValidDest(properties.dest);

    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (existing?.managed || (!existing && this.managedBootstrap?.isManaged(aiIndexId))) {
      throw new AiIndexManagedError(aiIndexId);
    }

    return this.writeRecord(aiIndexId, spaceId, {
      ...withoutIgnoredProperties(properties),
      ...keptFields(existing),
      managed: false,
    });
  }

  /**
   * Creates or fully replaces a managed AI index. Managed entries are owned by
   * the registering plugin and cannot be mutated via the public API.
   *
   * This is an idempotent upsert. It will overwrite an existing managed entry,
   * but refuses to clobber a user-owned (unmanaged) entry that squats the same
   * id, throwing {@link AiIndexIdConflictError} so the collision surfaces
   * instead of silently destroying user data.
   */
  async putManaged(
    aiIndexId: string,
    spaceId: string,
    properties: AiIndexProperties
  ): Promise<'created' | 'updated'> {
    await this.assertValidDest(properties.dest, { managed: true });
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (existing && !existing.managed) {
      throw new AiIndexIdConflictError(aiIndexId);
    }
    return this.writeRecord(
      aiIndexId,
      spaceId,
      { ...withoutIgnoredProperties(properties), ...keptFields(existing), managed: true },
      { create: !existing }
    );
  }

  private async writeRecord(
    aiIndexId: string,
    spaceId: string,
    properties: AiIndexRecordProperties,
    options?: { create?: boolean }
  ): Promise<'created' | 'updated'> {
    try {
      return await this.registryClient.put(aiIndexId, spaceId, properties, options);
    } catch (error) {
      if (isResponseError(error) && error.statusCode === 409) {
        throw new AiIndexConflictError(aiIndexId);
      }
      throw error;
    }
  }

  /**
   * Replaces only the feedback analysis block, leaving the rest of the entry —
   * including its `managed` flag and its dest — untouched.
   *
   * Unlike {@link put} this is permitted on managed entries. A managed entry's
   * *definition* is owned by the plugin that registers it, but which agent
   * analyzes it and how often is operator preference; without this carve-out
   * the indices that ship by default would be the only ones that could never
   * be analyzed.
   */
  async setFeedbackAnalysis(
    aiIndexId: string,
    spaceId: string,
    feedbackAnalysis: AiIndexFeedbackAnalysis
  ): Promise<AiIndexFeedbackAnalysis> {
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }

    // The dest is unchanged, so it is not re-validated here: an index whose
    // backing store was deleted after registration must still be switchable
    // off.
    await this.writeRecord(aiIndexId, spaceId, {
      ...toRecordProperties(existing),
      feedback_analysis: feedbackAnalysis,
    });

    return feedbackAnalysis;
  }

  /** Replaces the dreaming config of an AI index, managed or not, leaving the rest untouched. */
  async setDreaming(
    aiIndexId: string,
    spaceId: string,
    dreaming: AiIndexDreamingConfig
  ): Promise<AiIndexDreamingConfig> {
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    await this.writeRecord(aiIndexId, spaceId, { ...toRecordProperties(existing), dreaming });

    return dreaming;
  }

  /** Every AI index in the space with the workflow ids of its automations, for spend attribution. */
  async listSpendTargets(spaceId: string): Promise<AiIndexSpendTarget[]> {
    const records = await this.registryClient.list(spaceId);
    return records.map((record) => ({
      id: record.id,
      automationWorkflowIds: record.automations
        .filter(({ type }) => type === 'workflow')
        .map(({ value }) => value),
    }));
  }

  /**
   * Every registry record in every space. The registry APIs return one space at a
   * time, so this lists each space in turn.
   */
  async listAllSpaces(): Promise<AiIndexRecord[]> {
    const spaceIds = await this.getSpaceIds();
    const records = await Promise.all(spaceIds.map((spaceId) => this.registryClient.list(spaceId)));
    return records.flat();
  }

  async get(aiIndexId: string, spaceId: string): Promise<AiIndexItem> {
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (existing) {
      return this.toItem(existing);
    }
    if (!this.managedBootstrap?.isManaged(aiIndexId)) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    await this.managedBootstrap.ensure(aiIndexId, spaceId);
    const newManagedAiIndex = await this.registryClient.get(aiIndexId, spaceId);
    if (!newManagedAiIndex) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    return this.toItem(newManagedAiIndex);
  }

  /**
   * Fail-fast validation before expensive side effects.
   */
  async assertCanAcceptAutomation(
    aiIndexId: string,
    spaceId: string,
    automation?: { type: 'workflow'; value: string }
  ): Promise<void> {
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }

    assertAiIndexAcceptsAutomation(aiIndexId, existing, automation);
  }

  /**
   * Appends a workflow automation to an AI index, retrying on concurrent writes.
   */
  async addAutomation(
    aiIndexId: string,
    spaceId: string,
    automation: { type: 'workflow'; value: string }
  ): Promise<'attached' | 'already_attached'> {
    return pRetry(
      async () => {
        const existing = await this.registryClient.get(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }

        const { alreadyAttached } = assertAiIndexAcceptsAutomation(aiIndexId, existing, automation);
        if (alreadyAttached) {
          return 'already_attached';
        }

        await this.writeRecord(aiIndexId, spaceId, {
          ...toRecordProperties(existing),
          automations: [...existing.automations, automation],
        });

        return 'attached';
      },
      {
        retries: ADD_AUTOMATION_CONFLICT_RETRIES,
        onFailedAttempt: (error) => {
          if (!(error instanceof AiIndexConflictError)) {
            throw error;
          }
        },
      }
    );
  }

  /** Detaches a workflow automation from an AI index, retrying on concurrent writes. */
  async removeAutomation(
    aiIndexId: string,
    spaceId: string,
    automation: { type: 'workflow'; value: string }
  ): Promise<'removed' | 'not_attached'> {
    return pRetry(
      async () => {
        const existing = await this.registryClient.get(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }
        const automations = existing.automations.filter(
          (entry) => entry.type !== automation.type || entry.value !== automation.value
        );
        if (automations.length === existing.automations.length) {
          return 'not_attached';
        }

        await this.writeRecord(aiIndexId, spaceId, {
          ...toRecordProperties(existing),
          automations,
        });

        return 'removed';
      },
      {
        retries: ADD_AUTOMATION_CONFLICT_RETRIES,
        onFailedAttempt: (error) => {
          if (!(error instanceof AiIndexConflictError)) {
            throw error;
          }
        },
      }
    );
  }

  async list(spaceId: string): Promise<AiIndexItem[]> {
    const items = await this.searchSpace(spaceId);
    const missingManagedIds =
      this.managedBootstrap
        ?.getManagedIds()
        .filter((id) => !items.some((item) => item.id === id)) ?? [];
    if (missingManagedIds.length === 0) {
      return items;
    }

    // Bootstrap failures (e.g. an invalid managed dest) are isolated per id so
    // that one broken managed entry doesn't hide the rest of the space's list.
    await Promise.all(
      missingManagedIds.map(async (id) => {
        try {
          await this.managedBootstrap?.ensure(id, spaceId);
        } catch (error) {
          this.logger.warn(
            `Failed to bootstrap managed AI index '${id}' in space '${spaceId}': ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      })
    );
    return this.searchSpace(spaceId);
  }

  /**
   * Deletes the AI index entry only; backing indices are left untouched.
   * Managed entries cannot be deleted via the API.
   */
  async delete(aiIndexId: string, spaceId: string): Promise<void> {
    const existing = await this.registryClient.get(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    if (existing.managed) {
      throw new AiIndexManagedError(aiIndexId);
    }
    // Re-check the delete result: the entry may have been removed concurrently
    // between the existence lookup above and this call.
    const deleted = await this.registryClient.delete(aiIndexId, spaceId);
    if (!deleted) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
  }

  private async searchSpace(spaceId: string): Promise<AiIndexItem[]> {
    const records = await this.registryClient.list(spaceId);
    return records.slice(0, MAX_AI_INDICES).map((record) => this.toItem(record));
  }

  /** Managed documents are resolved against their registration on read; user-owned ones are returned as stored. */
  private toItem(document: AiIndexRecord): AiIndexItem {
    const registration = document.managed
      ? this.managedBootstrap?.getRegistration(document.id)
      : undefined;
    return toAiIndexItem(registration ? mergeManagedAiIndex(registration, document) : document);
  }

  /**
   * The dest value must name a single index or data stream, follow the
   * type-specific naming convention, and match the declared `type`. A managed
   * entry may also use the dot-prefixed form, which is reserved for
   * Kibana-internal backing stores.
   */
  private async assertValidDest(
    { type, value }: AiIndexDest,
    { managed = false }: { managed?: boolean } = {}
  ): Promise<void> {
    if (isIndexPattern(value)) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: it must name a single index or data stream, not a pattern`
      );
    }
    if (type === 'data_stream') {
      await this.assertValidDataStreamDest(value, managed);
    } else {
      await this.assertValidIndexDest(value, managed);
    }
  }

  private allowedDestPrefixes(basePrefix: string, managed: boolean): string[] {
    return managed ? [basePrefix, `.${basePrefix}`] : [basePrefix];
  }

  /** The dest value must be a type-specific prefix followed by a valid AI index id. */
  private assertDestValueFormat(value: string, prefixes: string[]): void {
    const prefix = prefixes.find((candidate) => value.startsWith(candidate));
    if (prefix === undefined) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: it must start with '${prefixes[0]}'`
      );
    }
    if (!AI_INDEX_ID_PATTERN.test(value.slice(prefix.length))) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: the part after '${prefix}' must be a valid AI index id`
      );
    }
  }

  /** Resolves the dest name, rejecting aliases since they cannot be a single write target. */
  private async resolveDest(value: string): Promise<{
    indices: estypes.IndicesResolveIndexResolveIndexItem[];
    dataStreams: estypes.IndicesResolveIndexResolveIndexDataStreamsItem[];
  }> {
    let resolved: estypes.IndicesResolveIndexResponse;
    try {
      resolved = await this.esClient.indices.resolveIndex({
        name: value,
        expand_wildcards: ['open', 'hidden', 'closed'],
      });
    } catch (error) {
      if (isResponseError(error) && error.statusCode === 404) {
        return { indices: [], dataStreams: [] };
      }
      throw error;
    }

    if (resolved.aliases.length > 0) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${resolved.aliases[0].name}' is an alias`
      );
    }
    return { indices: resolved.indices, dataStreams: resolved.data_streams };
  }

  private async assertValidDataStreamDest(value: string, managed: boolean): Promise<void> {
    const prefixes = this.allowedDestPrefixes(DATA_STREAM_PREFIX, managed);
    this.assertDestValueFormat(value, prefixes);

    const { indices, dataStreams } = await this.resolveDest(value);

    if (indices.length > 0) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${indices[0].name}' is not a data stream`
      );
    }

    const invalidPrefix = dataStreams.find(
      (ds) => !prefixes.some((prefix) => ds.name.startsWith(prefix))
    );
    if (invalidPrefix) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${invalidPrefix.name}' must start with '${DATA_STREAM_PREFIX}'`
      );
    }
  }

  private async assertValidIndexDest(value: string, managed: boolean): Promise<void> {
    const prefixes = this.allowedDestPrefixes(INDEX_PREFIX, managed);
    this.assertDestValueFormat(value, prefixes);

    const { indices, dataStreams } = await this.resolveDest(value);

    if (dataStreams.length > 0) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${dataStreams[0].name}' is not an index`
      );
    }

    const invalidPrefix = indices.find(
      (index) => !prefixes.some((prefix) => index.name.startsWith(prefix))
    );
    if (invalidPrefix) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${invalidPrefix.name}' must start with '${INDEX_PREFIX}'`
      );
    }

    const system = indices.find((index) => index.attributes.includes('system'));
    if (system) {
      throw new InvalidAiIndexDestError(
        `dest.value '${value}' is not allowed: '${system.name}' is a system index`
      );
    }
  }
}
