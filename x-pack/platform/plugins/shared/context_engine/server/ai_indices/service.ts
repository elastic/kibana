/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { isResponseError } from '@kbn/es-errors';
import { isEqual, omit } from 'lodash';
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
import type { AiIndexRunAutomations } from '../../common/run_settings_model';
import type { DreamingCursorSource } from '../../common/step_types/dreaming_cursor';
import { decodeAfter } from '../dreaming/session_transcripts';
import { isIndexPattern } from '../../common/ai_index_dest';
import { AI_INDEX_ID_PATTERN } from '../../common/validation';
import { createSpaceDslFilter } from '../utils/space_filter';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexManagedError,
  AiIndexNotFoundError,
  AiIndexIdConflictError,
  AiIndexAlreadyExistsError,
} from './errors';
import type {
  AiIndexDocument,
  AiIndexStorageClient,
  StoredAiIndexDocument,
  StoredDreamingConfig,
  StoredDreamingCursor,
} from './storage';
import { buildManagedAiIndexDocId, createAiIndexStorageClient } from './storage';
import { deriveAutomationHistory } from './automation_history';
import type { AiIndexAutomationInterval } from './automation_history';
import {
  attachedDreamingWorkflowIdsFor,
  dreamingBatchWorkflowPairsFor,
} from '../dreaming/schedule';
import { buildTraceQueries } from './trace_queries';
import { createAiIndexIdentityDslFilter } from '../utils/ai_index_identity_filter';

/** Keeps the first item of each id, in order. */
const uniqueById = (items: AiIndexItem[]): AiIndexItem[] => {
  const seen = new Set<string>();
  return items.filter(({ id }) => {
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
};

const withoutLegacyEdges = (dreaming: StoredDreamingConfig): AiIndexDreamingConfig => {
  if (!dreaming.entities || !('edges' in dreaming.entities)) {
    return dreaming;
  }
  const { edges: _legacyEdges, ...entities } = dreaming.entities;
  return { ...dreaming, entities };
};

/** Resolves the identity a pre-upgrade document carries implicitly, in its `_id` and its absence of a space. */
const toAiIndexDocument = (
  { dreaming, memory_enabled: _legacyMemoryEnabled, ...source }: StoredAiIndexDocument,
  docId: string
): AiIndexDocument => ({
  ...source,
  ...(dreaming !== undefined && { dreaming: withoutLegacyEdges(dreaming) }),
  id: source.id ?? docId,
  space: source.space ?? DEFAULT_SPACE_ID,
});

const toAiIndexItem = (document: AiIndexDocument, dest: AiIndexDest): AiIndexItem => ({
  id: document.id,
  ...(document.description !== undefined && { description: document.description }),
  ...(document.feedback_analysis !== undefined && {
    feedback_analysis: document.feedback_analysis,
  }),
  ...(document.dreaming !== undefined && { dreaming: document.dreaming }),
  ...(document.run_automations !== undefined && { run_automations: document.run_automations }),
  managed: document.managed ?? false,
  dest,
  automations: document.automations,
  sources: document.sources,
  traces: buildTraceQueries(document.traces ?? [], document.space),
  date_created: document.date_created,
  date_modified: document.date_modified,
});

export type AiIndexSearchTarget = Pick<AiIndexItem, 'id' | 'dest'>;

/** Orders ids as Elasticsearch orders keywords: by their UTF-8 bytes, not UTF-16 code units. */
const compareKeywords = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/**
 * Whether a tie-breaker is behind another within one time. A read with no tie-breaker skips
 * everything saved at that time, so none is ahead of any. Memory ids are ordered as text,
 * transcript events by session id, seq, then event id, as the readers order them. One that cannot be
 * decoded is not taken to be behind.
 */
const isAfterBehind = (
  source: DreamingCursorSource,
  after: string | undefined,
  other: string | undefined
): boolean => {
  if (!after) {
    return false;
  }
  if (!other) {
    return true;
  }
  if (source !== 'transcripts') {
    return compareKeywords(after, other) < 0;
  }
  const position = decodeAfter(after);
  const otherPosition = decodeAfter(other);
  if (!position || !otherPosition) {
    return false;
  }
  const bySession = compareKeywords(position.sessionId, otherPosition.sessionId);
  const byPosition =
    bySession ||
    position.seq - otherPosition.seq ||
    compareKeywords(position.eventId, otherPosition.eventId);
  return byPosition < 0;
};

/** Whether a cursor reads from before another: by time, then by tie-breaker within a time. */
const isCursorBehind = (
  source: DreamingCursorSource,
  cursor: { from: string; after?: string },
  other: { from: string; after?: string }
): boolean => {
  const byTime = Date.parse(cursor.from) - Date.parse(other.from);
  return byTime !== 0 ? byTime < 0 : isAfterBehind(source, cursor.after, other.after);
};

const keptFields = (
  existing: AiIndexDocument | undefined
): Pick<AiIndexDocument, 'dreaming' | 'dreaming_cursors' | 'run_automations'> => ({
  ...(existing?.dreaming !== undefined && { dreaming: existing.dreaming }),
  ...(existing?.run_automations !== undefined && { run_automations: existing.run_automations }),
  ...(existing?.dreaming_cursors !== undefined && {
    dreaming_cursors: existing.dreaming_cursors,
  }),
});

const IGNORED_BETWEEN_READS = [
  'dreaming',
  'run_automations',
  'dreaming_cursors',
  'automation_history',
  'date_modified',
] as const;

/**
 * Whether two reads of an entry differ only in what `keptFields` carries over a replacement, or
 * in what every write derives again from the stored entry (its attachment history and
 * modification date). A retried replacement derives the history from the entry as it now is.
 */
const differOnlyInKeptFields = (before: AiIndexDocument, after: AiIndexDocument): boolean =>
  isEqual(omit(before, IGNORED_BETWEEN_READS), omit(after, IGNORED_BETWEEN_READS));

const ADD_AUTOMATION_CONFLICT_RETRIES = 2;

/** Runs a read-modify-write again, a bounded number of times, while another write wins it. */
const retryOnConflict = <T>(write: () => Promise<T>): Promise<T> =>
  pRetry(write, {
    retries: ADD_AUTOMATION_CONFLICT_RETRIES,
    minTimeout: 50,
    onFailedAttempt: (error) => {
      if (!(error instanceof AiIndexConflictError)) {
        throw error;
      }
    },
  });

/** The fields of an AI index that run settings write; a missing one is left as it is. */
export interface RunSettingsIntentPatch {
  dreaming?: AiIndexDreamingConfig;
  feedback_analysis?: AiIndexFeedbackAnalysis;
  run_automations?: AiIndexRunAutomations;
}

/** A period during which a workflow was attached to an AI index; open ends are unset. */
export interface AiIndexSpendAutomation {
  workflowId: string;
  attachedAt?: string;
  removedAt?: string;
  /** The workflow whose spend this workflow's runs count toward, when it runs on its behalf. */
  countsAs?: string;
}

export interface AiIndexSpendTarget {
  id: string;
  automations: AiIndexSpendAutomation[];
}

const toSpendAutomations = (document: AiIndexDocument): AiIndexSpendAutomation[] => {
  // A managed AI index runs its dreaming workflows without attaching them as automations. Their
  // runs count for it from the start of the window, like an automation with no recorded start.
  const managedDreaming: AiIndexSpendAutomation[] =
    document.managed === true && document.dreaming !== undefined
      ? attachedDreamingWorkflowIdsFor(document.id, document.space).map(
          (workflowId): AiIndexSpendAutomation => ({ workflowId })
        )
      : [];
  const history = (document.automation_history ?? []).filter(({ type }) => type === 'workflow');
  const isActive = (workflowId: string) =>
    document.automations.some(({ type, value }) => type === 'workflow' && value === workflowId);
  const legacy = document.automations
    .filter(
      ({ type, value }) =>
        type === 'workflow' &&
        !history.some((entry) => entry.value === value && entry.removed_at === undefined)
    )
    .map(({ value }): AiIndexSpendAutomation => ({ workflowId: value }));
  const automations: AiIndexSpendAutomation[] = [
    ...history.map((entry: AiIndexAutomationInterval): AiIndexSpendAutomation => ({
      workflowId: entry.value,
      ...(entry.attached_at !== undefined && { attachedAt: entry.attached_at }),
      // An open interval of an automation that is no longer attached was closed by a writer that
      // did not record it; the document was last written then.
      ...(entry.removed_at !== undefined
        ? { removedAt: entry.removed_at }
        : !isActive(entry.value) && { removedAt: document.date_modified }),
    })),
    ...legacy,
    ...managedDreaming,
  ];
  // Each dreaming workflow delegates its model calls to a batch workflow that is never attached.
  // The runs of a batch workflow count toward its parent, over the same periods.
  const batchPairs = dreamingBatchWorkflowPairsFor(document.id, document.space);
  return [
    ...automations,
    ...batchPairs.flatMap(({ parentId, batchId }) =>
      automations
        .filter(({ workflowId }) => workflowId === parentId)
        .map((automation): AiIndexSpendAutomation => ({
          ...automation,
          workflowId: batchId,
          countsAs: parentId,
        }))
    ),
  ];
};

export interface AiIndexManagedBootstrap {
  isManaged: (id: string) => boolean;
  getManagedIds: () => string[];
  getRegistration: (id: string) => AiIndexProperties | undefined;
  ensure: (id: string, spaceId: string) => Promise<boolean>;
}

type AiIndexAutomationTarget = Pick<AiIndexDocument, 'managed' | 'automations'>;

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
 * Manages the AI index registry stored in the hidden
 * `.context-engine-ai-indices` system index. Reads and writes go through the
 * internal user; access is enforced at the API layer.
 */
export class AiIndexService {
  private readonly esClient: ElasticsearchClient;
  private readonly storageClient: AiIndexStorageClient;
  private readonly managedBootstrap?: AiIndexManagedBootstrap;
  private readonly logger: Logger;
  private readonly migrateLegacy?: () => Promise<void>;
  private legacyMigration?: Promise<void>;

  constructor({
    esClient,
    logger,
    managedBootstrap,
    migrateLegacy,
  }: {
    esClient: ElasticsearchClient;
    logger: Logger;
    managedBootstrap?: AiIndexManagedBootstrap;
    migrateLegacy?: () => Promise<void>;
  }) {
    this.esClient = esClient;
    this.storageClient = createAiIndexStorageClient({ esClient, logger });
    this.managedBootstrap = managedBootstrap;
    this.logger = logger;
    this.migrateLegacy = migrateLegacy;
    this.ensureLegacyMigrated().catch(() => {});
  }

  // Registry access waits on this; a failed attempt is retried on the next call.
  private ensureLegacyMigrated(): Promise<void> {
    if (!this.migrateLegacy) {
      return Promise.resolve();
    }
    if (!this.legacyMigration) {
      this.legacyMigration = this.migrateLegacy().catch((err) => {
        this.legacyMigration = undefined;
        this.logger.error(
          `Failed to migrate the legacy AI index registry: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        throw err;
      });
    }
    return this.legacyMigration;
  }

  /** Creates a new AI index. Duplicate ids throw {@link AiIndexAlreadyExistsError}. */
  async create(aiIndexId: string, spaceId: string, properties: AiIndexProperties): Promise<void> {
    if (this.managedBootstrap?.isManaged(aiIndexId)) {
      throw new AiIndexManagedError(aiIndexId);
    }
    await this.assertValidDest(properties.dest);

    const existing = await this.findDocument(aiIndexId, spaceId);
    if (existing) {
      throw new AiIndexAlreadyExistsError(aiIndexId);
    }

    // Uniqueness is a read-then-write check rather than `op_type: 'create'`, matching the Agent Builder persisted clients.
    await this.writeDocument(
      aiIndexId,
      spaceId,
      { ...properties, id: aiIndexId, space: spaceId, managed: false },
      undefined
    );
  }

  /**
   * Creates or fully replaces an AI index, preserving `date_created` on update.
   * Concurrent writes are guarded with optimistic concurrency control. A write that loses
   * is retried only while the entry differs from the one the replacement was based on by
   * its dreaming config and cursors, which a replacement keeps, or its attachment history, which
   * is derived again from the entry as it now is; any other concurrent
   * change, including the entry being deleted, surfaces as an {@link AiIndexConflictError}
   * so it is never overwritten or recreated. Managed
   * entries (registered by a plugin at startup) are immutable via this method.
   */
  async put(
    aiIndexId: string,
    spaceId: string,
    properties: AiIndexProperties
  ): Promise<'created' | 'updated'> {
    await this.assertValidDest(properties.dest);

    let basedOn: AiIndexDocument | undefined;
    return pRetry(
      async () => {
        const existing = await this.findDocument(aiIndexId, spaceId);
        if (basedOn && (!existing || !differOnlyInKeptFields(basedOn, existing.document))) {
          throw new pRetry.AbortError(new AiIndexConflictError(aiIndexId));
        }
        basedOn ??= existing?.document;
        if (
          existing?.document.managed ||
          (!existing && this.managedBootstrap?.isManaged(aiIndexId))
        ) {
          throw new AiIndexManagedError(aiIndexId);
        }

        return this.writeDocument(
          aiIndexId,
          spaceId,
          {
            ...properties,
            ...keptFields(existing?.document),
            id: aiIndexId,
            space: spaceId,
            managed: false,
          },
          existing
        );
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
    const existing = await this.findDocument(aiIndexId, spaceId);
    if (existing && !existing.document.managed) {
      throw new AiIndexIdConflictError(aiIndexId);
    }
    return this.writeDocument(
      aiIndexId,
      spaceId,
      {
        ...properties,
        ...keptFields(existing?.document),
        id: aiIndexId,
        space: spaceId,
        managed: true,
      },
      existing,
      { docId: buildManagedAiIndexDocId(spaceId, aiIndexId) }
    );
  }

  private async writeDocument(
    aiIndexId: string,
    spaceId: string,
    document: Omit<AiIndexDocument, 'date_created' | 'date_modified'>,
    existing: Awaited<ReturnType<typeof this.findDocument>>,
    options?: { docId?: string; keepDateModified?: boolean }
  ): Promise<'created' | 'updated'> {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const fullDocument: AiIndexDocument = {
      ...document,
      automation_history: deriveAutomationHistory({
        history: existing?.document.automation_history,
        previousAutomations: existing?.document.automations,
        nextAutomations: document.automations,
        previousModifiedAt: existing?.document.date_modified,
        now: nowDate,
      }),
      date_created: existing?.document.date_created ?? now,
      date_modified: options?.keepDateModified && existing ? existing.document.date_modified : now,
    };

    try {
      if (existing) {
        // Writing back to the existing `_id` upgrades a pre-upgrade document in place (it gains `id` and `space`) instead of duplicating it.
        await this.storageClient.index({
          id: existing.docId,
          document: fullDocument,
          if_seq_no: existing.seqNo,
          if_primary_term: existing.primaryTerm,
          refresh: 'wait_for',
        });
        return 'updated';
      }

      if (options?.docId) {
        await this.storageClient.index({
          id: options.docId,
          document: fullDocument,
          op_type: 'create',
          refresh: 'wait_for',
        });
      } else {
        await this.storageClient.index({
          document: fullDocument,
          refresh: 'wait_for',
        });
      }
      return 'created';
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
    await retryOnConflict(async () => {
      const existing = await this.findDocument(aiIndexId, spaceId);
      if (!existing) {
        throw new AiIndexNotFoundError(aiIndexId);
      }

      // The dest is unchanged, so it is not re-validated here: an index whose
      // backing store was deleted after registration must still be switchable
      // off.
      await this.writeDocument(
        aiIndexId,
        spaceId,
        {
          ...existing.document,
          feedback_analysis: feedbackAnalysis,
        },
        existing
      );
    });

    return feedbackAnalysis;
  }

  /** Replaces the dreaming config of an AI index, managed or not, leaving the rest untouched. */
  async setDreaming(
    aiIndexId: string,
    spaceId: string,
    dreaming: AiIndexDreamingConfig
  ): Promise<AiIndexDreamingConfig> {
    // A dreaming run saving its cursor, or an automation being attached, can win the write between
    // the read and the write. Reading again and applying the config again loses neither.
    await retryOnConflict(async () => {
      const existing = await this.findDocument(aiIndexId, spaceId);
      if (!existing) {
        throw new AiIndexNotFoundError(aiIndexId);
      }
      await this.writeDocument(aiIndexId, spaceId, { ...existing.document, dreaming }, existing);
    });

    return dreaming;
  }

  /**
   * Writes the intent of the run settings in one document write, retrying on concurrent writes,
   * leaving the rest untouched. `update` gets the document as it is and returns what to change, or
   * `undefined` to write nothing.
   * Permitted on managed AI indices.
   */
  async updateRunSettings(
    aiIndexId: string,
    spaceId: string,
    update: (current: AiIndexItem) => RunSettingsIntentPatch | undefined
  ): Promise<AiIndexItem> {
    return pRetry(
      async () => {
        const existing = await this.findDocument(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }
        const patch = update(this.toItem(existing.document));
        if (patch === undefined) {
          return this.toItem(existing.document);
        }
        const { document } = existing;
        const next: Omit<AiIndexDocument, 'date_created' | 'date_modified'> = {
          ...document,
          ...(patch.dreaming !== undefined && { dreaming: patch.dreaming }),
          ...(patch.feedback_analysis !== undefined && {
            feedback_analysis: patch.feedback_analysis,
          }),
          ...(patch.run_automations !== undefined && { run_automations: patch.run_automations }),
        };
        await this.writeDocument(aiIndexId, spaceId, next, existing);
        return this.toItem({ ...next, date_created: '', date_modified: '' });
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

  /** Where the last dreaming page of a source stopped, or undefined before any run saved one. */
  async getDreamingCursor(
    aiIndexId: string,
    spaceId: string,
    source: DreamingCursorSource
  ): Promise<StoredDreamingCursor | undefined> {
    const existing = await this.findDocument(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    return existing.document.dreaming_cursors?.[source];
  }

  /**
   * Saves where a dreaming page of a source stopped, leaving the rest of the entry untouched.
   * Retries on concurrent writes, so a config edit made while a run is saving is not lost. A
   * cursor behind the one saved is not written, so the cursor never moves back, and the one that
   * is kept comes back.
   */
  async setDreamingCursor(
    aiIndexId: string,
    spaceId: string,
    source: DreamingCursorSource,
    cursor: { from: string; after?: string }
  ): Promise<{ from: string; after?: string }> {
    return pRetry(
      async () => {
        const existing = await this.findDocument(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }
        const kept = existing.document.dreaming_cursors?.[source];
        const next = {
          from: cursor.from,
          ...(cursor.after !== undefined && cursor.after !== '' && { after: cursor.after }),
        };
        if (kept && isCursorBehind(source, next, kept)) {
          return { from: kept.from, ...(kept.after !== undefined && { after: kept.after }) };
        }
        await this.writeDocument(
          aiIndexId,
          spaceId,
          {
            ...existing.document,
            dreaming_cursors: {
              ...existing.document.dreaming_cursors,
              [source]: { ...next, date_saved: new Date().toISOString() },
            },
          },
          existing,
          { keepDateModified: true }
        );
        return next;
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

  /** Every AI index in the space with the attachment periods of its workflow automations, for spend attribution. */
  async listSpendTargets(spaceId: string): Promise<AiIndexSpendTarget[]> {
    await this.ensureLegacyMigrated();
    const response = await this.storageClient.search({
      size: MAX_AI_INDICES,
      track_total_hits: false,
      query: createSpaceDslFilter(spaceId),
    });
    return response.hits.hits.flatMap((hit) => {
      if (!hit._source || hit._id === undefined) {
        return [];
      }
      const document = toAiIndexDocument(hit._source, hit._id);
      return [
        {
          id: document.id,
          automations: toSpendAutomations(document),
        },
      ];
    });
  }

  async get(aiIndexId: string, spaceId: string): Promise<AiIndexItem> {
    const existing = await this.findDocument(aiIndexId, spaceId);
    if (existing) {
      return this.toItem(existing.document);
    }
    if (!this.managedBootstrap?.isManaged(aiIndexId)) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    await this.managedBootstrap.ensure(aiIndexId, spaceId);
    const newManagedAiIndex = await this.findDocument(aiIndexId, spaceId);
    if (!newManagedAiIndex) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    return this.toItem(newManagedAiIndex.document);
  }

  /**
   * Fail-fast validation before expensive side effects.
   */
  async assertCanAcceptAutomation(
    aiIndexId: string,
    spaceId: string,
    automation?: { type: 'workflow'; value: string }
  ): Promise<void> {
    const existing = await this.findDocument(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }

    assertAiIndexAcceptsAutomation(aiIndexId, existing.document, automation);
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
        const existing = await this.findDocument(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }

        const { alreadyAttached } = assertAiIndexAcceptsAutomation(
          aiIndexId,
          existing.document,
          automation
        );
        if (alreadyAttached) {
          return 'already_attached';
        }

        await this.writeDocument(
          aiIndexId,
          spaceId,
          {
            ...existing.document,
            automations: [...existing.document.automations, automation],
          },
          existing
        );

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
        const existing = await this.findDocument(aiIndexId, spaceId);
        if (!existing) {
          throw new AiIndexNotFoundError(aiIndexId);
        }
        const automations = existing.document.automations.filter(
          (entry) => entry.type !== automation.type || entry.value !== automation.value
        );
        if (automations.length === existing.document.automations.length) {
          return 'not_attached';
        }

        await this.writeDocument(
          aiIndexId,
          spaceId,
          { ...existing.document, automations },
          existing
        );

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

  async list(
    spaceId: string,
    { size = MAX_AI_INDICES }: { size?: number } = {}
  ): Promise<AiIndexItem[]> {
    return this.listWithManaged(spaceId, size, (query) => this.searchRegistry(query, size));
  }

  /** Reads only the identity and effective destination needed for lifecycle checks and recall. */
  async listSearchTargets(
    spaceId: string,
    { size }: { size: number }
  ): Promise<AiIndexSearchTarget[]> {
    return this.listWithManaged(spaceId, size, (query) =>
      this.readRegistry(query, size, {
        _source: ['id', 'managed', 'dest'],
        map: (source, docId) => {
          const id = source.id ?? docId;
          return { id, dest: this.effectiveDest(id, source) };
        },
      })
    );
  }

  private async listWithManaged<T extends AiIndexSearchTarget>(
    spaceId: string,
    size: number,
    read: (query: estypes.QueryDslQueryContainer) => Promise<T[]>
  ): Promise<T[]> {
    const query = createSpaceDslFilter(spaceId);
    const items = await read(query);
    const managedIds = this.managedBootstrap?.getManagedIds() ?? [];
    if (managedIds.length === 0) {
      return items;
    }

    // A full window may have cut off managed ids that sort past the cap, so
    // their absence from it says nothing about whether they exist.
    const presentIds =
      items.length < size
        ? new Set(items.map(({ id }) => id))
        : await this.findExistingManagedIds(managedIds, spaceId);
    const missingManagedIds = managedIds.filter((id) => !presentIds.has(id));
    if (missingManagedIds.length === 0) {
      return items;
    }

    await this.bootstrapManaged(missingManagedIds, spaceId);
    return read(query);
  }

  /**
   * The AI indices of the space among `aiIndexIds`, sorted by id, one per id. Unknown ids are left
   * out; managed ids without an entry yet are bootstrapped first.
   */
  async listByIds(aiIndexIds: readonly string[], spaceId: string): Promise<AiIndexItem[]> {
    const ids = [...new Set(aiIndexIds)];
    if (ids.length === 0) {
      return [];
    }

    const query = createAiIndexIdentityDslFilter(ids, spaceId);
    // Concurrent creates can leave several entries for one id. The extra room keeps those copies
    // from pushing other requested ids out of the window.
    const size = ids.length + MAX_AI_INDICES;
    const items = uniqueById(await this.searchRegistry(query, size));
    const presentIds = new Set(items.map(({ id }) => id));
    const missingManagedIds = ids.filter(
      (id) => !presentIds.has(id) && this.managedBootstrap?.isManaged(id)
    );
    if (missingManagedIds.length === 0) {
      return items;
    }

    await this.bootstrapManaged(missingManagedIds, spaceId);
    return uniqueById(await this.searchRegistry(query, size));
  }

  /**
   * Deletes the AI index entry only; backing indices are left untouched.
   * Managed entries cannot be deleted via the API.
   */
  async delete(aiIndexId: string, spaceId: string): Promise<void> {
    const existing = await this.findDocument(aiIndexId, spaceId);
    if (!existing) {
      throw new AiIndexNotFoundError(aiIndexId);
    }
    if (existing.document.managed) {
      throw new AiIndexManagedError(aiIndexId);
    }
    // Re-check the delete result: the entry may have been removed concurrently
    // between the existence lookup above and this call.
    const { result } = await this.storageClient.delete({
      id: existing.docId,
    });
    if (result === 'not_found') {
      throw new AiIndexNotFoundError(aiIndexId);
    }
  }

  // Bootstrap failures (e.g. an invalid managed dest) are isolated per id so that one broken managed
  // entry doesn't hide the rest of the result.
  private async bootstrapManaged(managedIds: readonly string[], spaceId: string): Promise<void> {
    await Promise.all(
      managedIds.map(async (id) => {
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
  }

  private async searchRegistry(
    query: estypes.QueryDslQueryContainer,
    size: number
  ): Promise<AiIndexItem[]> {
    return this.readRegistry(query, size, {
      map: (source, docId) => this.toItem(toAiIndexDocument(source, docId)),
    });
  }

  private async readRegistry<T, K extends keyof StoredAiIndexDocument>(
    query: estypes.QueryDslQueryContainer,
    size: number,
    {
      _source,
      map,
    }: {
      _source?: K[];
      map: (source: Pick<StoredAiIndexDocument, K>, docId: string) => T;
    }
  ): Promise<T[]> {
    await this.ensureLegacyMigrated();
    const response = await this.storageClient.search({
      size,
      track_total_hits: false,
      query,
      ...(_source && { _source }),
      // Pre-upgrade documents have no `id` to sort on and land at the end, where `_doc` keeps
      // their order stable rather than leaving it undefined under the `size` cap.
      sort: [{ id: { order: 'asc', missing: '_last' } }, { _doc: { order: 'asc' } }],
    });
    return response.hits.hits.flatMap((hit) => {
      if (!hit._source || hit._id === undefined) {
        return [];
      }
      return [map(hit._source, hit._id)];
    });
  }

  /**
   * Managed ids that already hold a document in the space. A failed lookup reports every id
   * present, leaving repair to `get` or to the next list.
   */
  private async findExistingManagedIds(
    managedIds: string[],
    spaceId: string
  ): Promise<Set<string>> {
    try {
      const response = await this.storageClient.search({
        size: managedIds.length,
        track_total_hits: false,
        _source: ['id'],
        query: {
          bool: { filter: [createSpaceDslFilter(spaceId), { terms: { id: managedIds } }] },
        },
      });
      return new Set(
        response.hits.hits.flatMap((hit) => (hit._source?.id ? [hit._source.id] : []))
      );
    } catch (error) {
      this.logger.warn(
        `Failed to resolve managed AI indices in space '${spaceId}': ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return new Set(managedIds);
    }
  }

  private effectiveDest(
    id: string,
    { managed, dest }: Pick<StoredAiIndexDocument, 'managed' | 'dest'>
  ): AiIndexDest {
    return managed ? (this.managedBootstrap?.getRegistration(id)?.dest ?? dest) : dest;
  }

  private toItem(document: AiIndexDocument): AiIndexItem {
    return toAiIndexItem(document, this.effectiveDest(document.id, document));
  }

  private async findDocument(
    aiIndexId: string,
    spaceId: string
  ): Promise<
    | {
        docId: string;
        document: AiIndexDocument;
        seqNo?: number;
        primaryTerm?: number;
      }
    | undefined
  > {
    await this.ensureLegacyMigrated();
    const response = await this.storageClient.search({
      size: 1,
      track_total_hits: false,
      seq_no_primary_term: true,
      query: createAiIndexIdentityDslFilter(aiIndexId, spaceId),
    });

    const [hit] = response.hits.hits;
    if (!hit?._source || hit._id === undefined) {
      return undefined;
    }
    return {
      docId: hit._id,
      document: toAiIndexDocument(hit._source, hit._id),
      seqNo: hit._seq_no,
      primaryTerm: hit._primary_term,
    };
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
