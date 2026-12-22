/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, pick } from 'lodash';
import pRetry from 'p-retry';
import type { ElasticsearchClient } from '@kbn/core/server';
import {
  ENTITY_TYPE_PREFIX,
  FACT_TYPE_PREFIX,
  isDreamedKiType,
  LAST_SEEN_AT_ATTRIBUTE,
  OCCURRENCES_ATTRIBUTE,
  RELATIONSHIP_KEY_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  RELATIONSHIP_RELATION_ATTRIBUTE,
} from '../../common/dreaming';
import type { AccessPattern } from '../../common/step_types/apply_dream_changes';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import { kiUri } from '../../common/ki_uri';
import { MAX_KI_REFERENCES } from '../../common/step_types/ki';
import { KiConflictError, KiNotFoundError } from '../ai_indices/errors';
import {
  bulkPutKiRevisions,
  findKiRevision,
  isKiDeleted,
  mergeKiDoc,
  putKiRevision,
  rewrittenKiTimestamp,
  type KiBulkWrite,
  type KiRevision,
  type KiWriter,
  type StoredKi,
} from '../ai_indices/ki_revision';
import { findLinkingRelationshipIds } from '../ai_indices/ki_relationships';
import { isPersonEdited, softDeleteKi } from '../ai_indices/ki_write';
import {
  accessPatternAttributes,
  accessPatternsOf,
  baseContent,
  renderContent,
  withoutAccessPatternAttributes,
} from './access_patterns';
import {
  citedMemoryIds,
  occurrencesOf,
  type DreamedKi,
  type DreamedKiAttributes,
  type DreamedKiReference,
} from './dreamed_ki';
import { isMemoryKiId, memoryUri } from './ids';
import {
  derivedPermissions,
  isVisibleInSpace,
  samePermissions,
  type KiPermissions,
} from './permissions';
import type {
  DeleteOperation,
  DreamingOperation,
  UpsertEntityOperation,
  UpsertFactOperation,
} from './resolve_change_set';
import type { RelationshipOperation, UpsertRelationshipOperation } from './resolve_relationships';

const WRITE_CONFLICT_RETRIES = 3;

export interface ApplyCounts {
  created: number;
  updated: number;
  deleted: number;
}

export interface ApplyResult extends ApplyCounts {
  /** Writes refused: the KI has different permissions than its memories, or a person edited it. */
  rejected: Array<{ item: string; reason: string }>;
}

/** A KI a dry run would write, as it would be stored; `ki` is absent when it would be deleted. */
export interface PlannedWrite {
  change: 'created' | 'updated' | 'deleted';
  ki?: StoredKi;
}

export interface ApplyContext {
  esClient: ElasticsearchClient;
  aiIndexId: string;
  dest: AiIndexDest;
  writer: KiWriter;
  /** The space dreaming runs in: KIs it cannot see there are left alone. */
  spaceId: string;
  /** The permissions of each memory the model was shown. */
  memoryPermissions: ReadonlyMap<string, KiPermissions | undefined>;
  /** The label of each memory a write may cite, stored as its reference's description. */
  memoryLabels?: ReadonlyMap<string, string>;
  /**
   * For writes without memories: who the KIs may be for, in place of the memories' permissions.
   * Each KI keeps its own permissions. `own` accepts any KI.
   */
  audience?: { permissions?: KiPermissions } | 'own';
  /** A person decided the writes, so they may rewrite and tombstone KIs a person edited. */
  personDecided?: boolean;
  abortSignal?: AbortSignal;
  /** Collects the writes by KI id instead of storing them. */
  dryRun?: Map<string, PlannedWrite>;
  /** Collects each KI stored by `applyOperations`, by id. */
  written?: Map<string, StoredKi>;
}

const referenceKey = ({ uri, relation, description }: DreamedKiReference): string =>
  `${relation ?? ''}\u0000${relation === 'relates_to' ? (description ?? '') : ''}\u0000${uri}`;

/** Adds references without duplicates, dropping the oldest `derived_from` ones over the cap. */
export const addReferences = (
  current: readonly DreamedKiReference[] | undefined,
  additions: readonly DreamedKiReference[]
): DreamedKiReference[] => {
  const byKey = new Map<string, DreamedKiReference>();
  for (const reference of [...(current ?? []), ...additions]) {
    const key = referenceKey(reference);
    const existing = byKey.get(key);
    const { uri, relation } = existing ?? reference;
    const description = reference.description || existing?.description || undefined;
    byKey.set(key, {
      uri,
      ...(relation !== undefined && { relation }),
      ...(description !== undefined && { description }),
    });
  }
  const references = [...byKey.values()];
  while (references.length > MAX_KI_REFERENCES) {
    const index = references.findIndex(({ relation }) => relation === 'derived_from');
    if (index === -1) {
      break;
    }
    references.splice(index, 1);
  }
  return references.slice(-MAX_KI_REFERENCES);
};

const sourceReferences = (
  { memoryLabels }: ApplyContext,
  sourceMemoryIds: readonly string[]
): DreamedKiReference[] =>
  sourceMemoryIds.map((id) => {
    const description = isMemoryKiId(id) ? undefined : memoryLabels?.get(id);
    return {
      uri: memoryUri(id),
      relation: 'derived_from',
      ...(description !== undefined && { description }),
    };
  });

/** Builds the KI to store; undefined when it would not change. */
export type BuildDocument = (
  current: DreamedKi | undefined
) => Omit<DreamedKi, 'governance'> | undefined;

type BuildPermittedDocument = (
  current: DreamedKi | undefined
) => Omit<DreamedKi, 'governance'> | 'rejected' | undefined;

export type WriteResult = 'created' | 'updated' | 'skipped' | 'rejected';

const activeSource = (revision: KiRevision | undefined): DreamedKi | undefined => {
  const source = revision?.source as DreamedKi | undefined;
  return source && !isKiDeleted(source) ? source : undefined;
};

const storedDocument = (
  document: Omit<DreamedKi, 'governance'>,
  kiId: string,
  current: DreamedKi | undefined,
  writer: KiWriter,
  dest: AiIndexDest
): StoredKi => {
  const now = new Date().toISOString();
  return {
    ...document,
    '@timestamp': rewrittenKiTimestamp(dest, current, now),
    id: kiId,
    updated_at: now,
    governance: {
      provenance: {
        created_by: current?.governance?.provenance?.created_by ?? writer,
        updated_by: writer,
      },
      lifecycle: { status: 'active' },
    },
  } satisfies StoredKi;
};

const hiddenFrom = ({ spaceId }: ApplyContext, revision: KiRevision | undefined): boolean => {
  const source = revision?.source as DreamedKi | undefined;
  return source !== undefined && !isVisibleInSpace(source.permissions, spaceId);
};

const batchPermissions = ({
  spaceId,
  memoryPermissions,
}: ApplyContext): KiPermissions | undefined =>
  derivedPermissions([...memoryPermissions.values()], spaceId);

const fitsAudience = (
  audience: NonNullable<ApplyContext['audience']>,
  permissions: KiPermissions | undefined
): boolean => audience === 'own' || samePermissions(permissions, audience.permissions);

const SIGHTING_ATTRIBUTES = [OCCURRENCES_ATTRIBUTE, LAST_SEEN_AT_ATTRIBUTE];

/** Keeps what a person-edited KI says, taking only the new sighting and references. */
const keepPersonEdits = (
  current: DreamedKi,
  document: Omit<DreamedKi, 'governance'>
): Omit<DreamedKi, 'governance'> | undefined => {
  const attributes = { ...current.attributes, ...pick(document.attributes, SIGHTING_ATTRIBUTES) };
  const { references } = document;
  if (isEqual(attributes, current.attributes) && isEqual(references, current.references)) {
    return undefined;
  }
  return {
    ...current,
    attributes,
    references,
  };
};

const withDerivedPermissions =
  (
    context: ApplyContext,
    sourceMemoryIds: readonly string[],
    build: BuildDocument
  ): BuildPermittedDocument =>
  (current) => {
    const { spaceId, memoryPermissions, audience, personDecided = false } = context;
    if (audience !== undefined) {
      if (current && !fitsAudience(audience, current.permissions)) {
        return 'rejected';
      }
      const built = build(current);
      return built && current && isPersonEdited(current) && !personDecided
        ? keepPersonEdits(current, built)
        : built;
    }
    const cited = new Set(current ? citedMemoryIds(current) : []);
    const sources = sourceMemoryIds.filter((id) => memoryPermissions.has(id) || !cited.has(id));
    const permissions =
      sources.length > 0
        ? derivedPermissions(
            sources.map((id) => memoryPermissions.get(id)),
            spaceId
          )
        : batchPermissions(context);
    if (current && !samePermissions(current.permissions, permissions)) {
      return 'rejected';
    }
    const built = build(current);
    const document =
      built && current && isPersonEdited(current) ? keepPersonEdits(current, built) : built;
    return document && permissions ? { ...document, permissions } : document;
  };

const planDocument = async (
  context: ApplyContext,
  planned: Map<string, PlannedWrite>,
  kiId: string,
  build: BuildPermittedDocument
): Promise<WriteResult> => {
  const { esClient, aiIndexId, dest, writer, abortSignal } = context;
  const previous = planned.get(kiId);
  const revision = previous
    ? undefined
    : await findKiRevision({ esClient, aiIndexId, dest, kiId, includeSource: true, abortSignal });
  if (hiddenFrom(context, revision)) {
    return 'skipped';
  }
  const current = previous ? (previous.ki as DreamedKi | undefined) : activeSource(revision);
  const document = build(current);
  if (document === 'rejected') {
    return document;
  }
  if (!document) {
    return 'skipped';
  }
  planned.set(kiId, {
    change: previous?.change === 'created' || !current ? 'created' : 'updated',
    ki: storedDocument(document, kiId, current, writer, dest),
  });
  return current ? 'updated' : 'created';
};

const writeDocument = async (
  context: ApplyContext,
  kiId: string,
  sourceMemoryIds: readonly string[],
  buildDocument: BuildDocument
): Promise<WriteResult> => {
  const { esClient, aiIndexId, dest, writer, abortSignal, dryRun, written } = context;
  const build = withDerivedPermissions(context, sourceMemoryIds, buildDocument);
  if (dryRun) {
    return planDocument(context, dryRun, kiId, build);
  }
  return pRetry(
    async () => {
      const revision = await findKiRevision({
        esClient,
        aiIndexId,
        dest,
        kiId,
        includeSource: true,
        abortSignal,
      });
      if (hiddenFrom(context, revision)) {
        return 'skipped' as const;
      }
      const current = activeSource(revision);
      const document = build(current);
      if (document === 'rejected') {
        return document;
      }
      if (!document) {
        return 'skipped' as const;
      }
      const stored = storedDocument(document, kiId, current, writer, dest);
      await putKiRevision({
        esClient,
        aiIndexId,
        dest,
        kiId,
        document: stored,
        existing: dest.type === 'data_stream' ? undefined : revision,
        failIfExists: revision === undefined,
        refresh: true,
        abortSignal,
      });
      written?.set(kiId, stored);
      return current ? ('updated' as const) : ('created' as const);
    },
    {
      retries: WRITE_CONFLICT_RETRIES,
      onFailedAttempt: (error) => {
        if (!(error instanceof KiConflictError)) {
          throw error;
        }
      },
    }
  );
};

const latest = (...dates: Array<string | undefined>): string | undefined =>
  dates
    .filter((date): date is string => date !== undefined && !Number.isNaN(Date.parse(date)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .pop();

const sightingAttributes = (
  current: DreamedKi | undefined,
  sourceMemoryIds: readonly string[],
  lastSeenAt: string | undefined
): DreamedKiAttributes => {
  const cited = new Set(current ? citedMemoryIds(current) : []);
  const seenAgain = new Set(sourceMemoryIds.filter((id) => !cited.has(id))).size;
  const currentLastSeenAt = current?.attributes?.[LAST_SEEN_AT_ATTRIBUTE];
  const lastSeen = latest(
    typeof currentLastSeenAt === 'string' ? currentLastSeenAt : undefined,
    lastSeenAt
  );
  return {
    [OCCURRENCES_ATTRIBUTE]: occurrencesOf(current) + seenAgain,
    ...(lastSeen !== undefined && { [LAST_SEEN_AT_ATTRIBUTE]: lastSeen }),
  };
};

const withAccessPatterns = (
  current: DreamedKi | undefined,
  content: string | undefined,
  accessPatterns: AccessPattern[] | undefined,
  attributes: DreamedKiAttributes
): Pick<DreamedKi, 'content' | 'attributes'> => {
  const patterns = accessPatterns ?? accessPatternsOf(current);
  const rendered = renderContent(content ?? baseContent(current?.content), patterns);
  return {
    ...(rendered !== undefined && { content: rendered }),
    attributes: {
      ...withoutAccessPatternAttributes(attributes),
      ...accessPatternAttributes(patterns),
    },
  };
};

/** What an upsert writes: the KI, the memories it comes from, and how to build it. */
interface UpsertSpec {
  kiId: string;
  sourceMemoryIds: readonly string[];
  build: BuildDocument;
}

const upsertEntity = (context: ApplyContext, operation: UpsertEntityOperation): UpsertSpec => ({
  kiId: operation.id,
  sourceMemoryIds: operation.sourceMemoryIds,
  build: (current) => ({
    ...current,
    id: operation.id,
    type: `${ENTITY_TYPE_PREFIX}${operation.type}`,
    title: operation.title,
    ...(operation.description !== undefined && { description: operation.description }),
    ...withAccessPatterns(current, operation.content, operation.accessPatterns, {
      ...current?.attributes,
      ...operation.attributes,
      ...sightingAttributes(current, operation.sourceMemoryIds, operation.lastSeenAt),
    }),
    references: addReferences(
      current?.references,
      sourceReferences(context, operation.sourceMemoryIds)
    ),
  }),
});

const upsertFact = (context: ApplyContext, operation: UpsertFactOperation): UpsertSpec => ({
  kiId: operation.id,
  sourceMemoryIds: operation.sourceMemoryIds,
  build: (current) => ({
    ...current,
    id: operation.id,
    type: `${FACT_TYPE_PREFIX}${operation.type}`,
    title: operation.title,
    ...withAccessPatterns(current, operation.content, operation.accessPatterns, {
      ...current?.attributes,
      ...sightingAttributes(current, operation.sourceMemoryIds, operation.lastSeenAt),
    }),
    references: addReferences(
      current?.references,
      sourceReferences(context, operation.sourceMemoryIds)
    ),
  }),
});

export const relationshipTitle = ({
  from,
  relation,
  to,
}: Pick<UpsertRelationshipOperation, 'relation'> & {
  from: { title: string };
  to: { title: string };
}): string => `${from.title} ${relation.replace(/_/g, ' ')} ${to.title}`;

export const relationshipContent = (title: string, description: string | undefined): string =>
  description !== undefined ? `${title}.\n${description}` : `${title}.`;

const endReference = ({ id }: Pick<DreamedKi, 'id'>): DreamedKiReference => ({
  uri: kiUri(id),
  relation: 'relates_to',
});

/**
 * The references of a relationship: its two ends, replacing any references to them it had, then
 * the rest of `current`, then `additions`.
 */
export const relationshipReferences = (
  from: Pick<DreamedKi, 'id'>,
  to: Pick<DreamedKi, 'id'>,
  current: readonly DreamedKiReference[] | undefined,
  additions: readonly DreamedKiReference[] = []
): DreamedKiReference[] => {
  const ends = [endReference(from), endReference(to)];
  const isEnd = ({ uri, relation }: DreamedKiReference): boolean =>
    relation === 'relates_to' && ends.some((end) => end.uri === uri);
  return addReferences([...ends, ...(current ?? []).filter((ref) => !isEnd(ref))], additions);
};

const upsertRelationship = (
  context: ApplyContext,
  operation: UpsertRelationshipOperation
): UpsertSpec => ({
  kiId: operation.id,
  sourceMemoryIds: operation.sourceMemoryIds,
  build: (current) => {
    const title = relationshipTitle(operation);
    const description = operation.description ?? current?.description;
    const references = relationshipReferences(
      operation.from,
      operation.to,
      current?.references,
      sourceReferences(context, operation.sourceMemoryIds)
    );
    if (
      current?.title === title &&
      current.description === description &&
      isEqual(current.references, references)
    ) {
      return undefined;
    }
    return {
      ...current,
      id: operation.id,
      type: RELATIONSHIP_KI_TYPE,
      title,
      ...(description !== undefined && { description }),
      content: relationshipContent(title, description),
      attributes: {
        ...current?.attributes,
        [RELATIONSHIP_RELATION_ATTRIBUTE]: operation.relation,
        [RELATIONSHIP_KEY_ATTRIBUTE]: operation.key,
      },
      references,
    };
  },
});

type UpsertOperation = Exclude<DreamingOperation | RelationshipOperation, DeleteOperation>;

const rejectedItemOf = (operation: UpsertOperation): string => {
  switch (operation.op) {
    case 'upsert_entity':
      return `entity ${operation.id}`;
    case 'upsert_fact':
      return `fact ${operation.id}`;
    case 'upsert_relationship':
      return `relationship ${operation.from.id} ${operation.relation} ${operation.to.id}`;
  }
};

const upsertSpecOf = (context: ApplyContext, operation: UpsertOperation): UpsertSpec => {
  switch (operation.op) {
    case 'upsert_entity':
      return upsertEntity(context, operation);
    case 'upsert_fact':
      return upsertFact(context, operation);
    case 'upsert_relationship':
      return upsertRelationship(context, operation);
  }
};

export type DeleteResult = 'deleted' | 'skipped' | 'rejected' | 'person_edited';

const deletable = async (
  context: ApplyContext,
  kiId: string
): Promise<'allowed' | Exclude<DeleteResult, 'deleted'>> => {
  const { esClient, aiIndexId, dest, abortSignal } = context;
  const revision = await findKiRevision({
    esClient,
    aiIndexId,
    dest,
    kiId,
    includeSource: true,
    abortSignal,
  });
  if (revision === undefined || hiddenFrom(context, revision)) {
    return 'skipped';
  }
  const source = revision.source as DreamedKi;
  const { audience, personDecided = false } = context;
  if (isPersonEdited(source) && !personDecided) {
    return 'person_edited';
  }
  const fits =
    audience !== undefined
      ? fitsAudience(audience, source.permissions)
      : samePermissions(source.permissions, batchPermissions(context));
  return fits ? 'allowed' : 'rejected';
};

const planDelete = async (
  context: ApplyContext,
  planned: Map<string, PlannedWrite>,
  kiId: string
): Promise<DeleteResult> => {
  const check = planned.has(kiId) ? 'allowed' : await deletable(context, kiId);
  if (check !== 'allowed') {
    return check;
  }
  planned.set(kiId, { change: 'deleted' });
  return 'deleted';
};

const deleteDocument = async (context: ApplyContext, kiId: string): Promise<DeleteResult> => {
  const { esClient, aiIndexId, dest, writer, abortSignal, dryRun } = context;
  if (dryRun) {
    return planDelete(context, dryRun, kiId);
  }
  const check = await deletable(context, kiId);
  if (check !== 'allowed') {
    return check;
  }
  try {
    await softDeleteKi(esClient, {
      aiIndexId,
      dest,
      kiId,
      writer,
      deleteLinkedRelationships: true,
      abortSignal,
    });
    return 'deleted';
  } catch (error) {
    if (error instanceof KiNotFoundError) {
      return 'skipped';
    }
    throw error;
  }
};

const deleteKi = async (context: ApplyContext, kiId: string): Promise<DeleteResult> => {
  const { esClient, dest, abortSignal, dryRun } = context;
  const deleted = await deleteDocument(context, kiId);
  if (deleted !== 'deleted' || !dryRun) {
    return deleted;
  }
  for (const relationshipId of await findLinkingRelationshipIds({
    esClient,
    dest,
    kiId,
    abortSignal,
  })) {
    dryRun.set(relationshipId, { change: 'deleted' });
  }
  return 'deleted';
};

/** Writes one KI built from its newest revision. The context must set `audience`. */
export const writeKi = (
  context: ApplyContext,
  kiId: string,
  build: BuildDocument
): Promise<WriteResult> => writeDocument(context, kiId, [], build);

/** Tombstones one KI and the relationships that link it. The context must set `audience`. */
export const tombstoneKi = (context: ApplyContext, kiId: string): Promise<DeleteResult> =>
  deleteKi(context, kiId);

type Operation = DreamingOperation | RelationshipOperation;

type Outcome = WriteResult | DeleteResult;

/** One KI of a batch: the revision it was read at and the state the batch has planned for it. */
interface KiPlan {
  kiId: string;
  revision?: KiRevision;
  hidden: boolean;
  /** The KI as the batch sees it, tombstones included. */
  state?: StoredKi;
  change?: PlannedWrite['change'];
  changed: boolean;
  /** Indexes of the operations that target this KI, in order. */
  steps: number[];
}

const tombstoneOf = (
  source: StoredKi,
  kiId: string,
  writer: KiWriter,
  dest: AiIndexDest
): StoredKi => {
  const updatedAt = new Date().toISOString();
  return {
    ...mergeKiDoc(source, {
      updated_at: updatedAt,
      governance: {
        provenance: { updated_by: writer },
        lifecycle: { status: 'deleted' },
      },
    }),
    ...(dest.type === 'data_stream' && { '@timestamp': updatedAt }),
    id: source.id ?? kiId,
  };
};

const readPlan = async (context: ApplyContext, plan: Pick<KiPlan, 'kiId'>): Promise<KiPlan> => {
  const { esClient, aiIndexId, dest, abortSignal } = context;
  const revision = await findKiRevision({
    esClient,
    aiIndexId,
    dest,
    kiId: plan.kiId,
    includeSource: true,
    abortSignal,
  });
  return {
    kiId: plan.kiId,
    revision,
    hidden: hiddenFrom(context, revision),
    state: revision?.source,
    changed: false,
    steps: [],
  };
};

const planUpsert = (context: ApplyContext, plan: KiPlan, spec: UpsertSpec): WriteResult => {
  if (plan.hidden) {
    return 'skipped';
  }
  const current = plan.state && !isKiDeleted(plan.state) ? (plan.state as DreamedKi) : undefined;
  const document = withDerivedPermissions(context, spec.sourceMemoryIds, spec.build)(current);
  if (document === 'rejected') {
    return document;
  }
  if (!document) {
    return 'skipped';
  }
  plan.change = plan.change === 'created' || !current ? 'created' : 'updated';
  plan.state = storedDocument(document, plan.kiId, current, context.writer, context.dest);
  plan.changed = true;
  return current ? 'updated' : 'created';
};

const planTombstone = (context: ApplyContext, plan: KiPlan): DeleteResult => {
  const { state } = plan;
  if (plan.hidden || !state) {
    return 'skipped';
  }
  if (isPersonEdited(state)) {
    return 'person_edited';
  }
  const { audience } = context;
  const fits =
    audience !== undefined
      ? fitsAudience(audience, state.permissions as KiPermissions | undefined)
      : samePermissions(state.permissions as KiPermissions | undefined, batchPermissions(context));
  if (!fits) {
    return 'rejected';
  }
  if (!isKiDeleted(state)) {
    plan.state = tombstoneOf(state, plan.kiId, context.writer, context.dest);
    plan.changed = true;
  }
  plan.change = 'deleted';
  return 'deleted';
};

const planStep = (context: ApplyContext, plan: KiPlan, operation: Operation): Outcome =>
  operation.op === 'delete'
    ? planTombstone(context, plan)
    : planUpsert(context, plan, upsertSpecOf(context, operation));

/** Whether the plan has something to store: a KI that did not exist and was deleted again has not. */
const hasWrite = ({ changed, state, revision }: KiPlan): boolean =>
  changed && state !== undefined && (revision !== undefined || !isKiDeleted(state));

/** Whether the KI already had a stored tombstone when the batch read it. */
const wasDeleted = ({ revision }: KiPlan): boolean =>
  revision !== undefined && isKiDeleted(revision.source);

const bulkWriteOf = (plan: KiPlan): KiBulkWrite => ({
  kiId: plan.kiId,
  document: plan.state as StoredKi,
  existing: plan.revision,
});

const writeFailure = (kiId: string, error: string) =>
  new Error(`Could not write the KI '${kiId}': ${error}`);

/**
 * Sends the writes in one bulk request. A write that lost to a concurrent one is rebuilt by
 * `rebuild` and sent again, up to WRITE_CONFLICT_RETRIES times.
 */
const bulkWithRetries = async <T extends { kiId: string }>(
  context: ApplyContext,
  items: T[],
  toWrite: (item: T) => KiBulkWrite,
  rebuild: (item: T) => Promise<T | undefined>,
  committed?: Set<string>
): Promise<void> => {
  const { esClient, aiIndexId, dest, abortSignal } = context;
  let pending = items;
  for (let attempt = 0; pending.length > 0; attempt++) {
    const results = await bulkPutKiRevisions({
      esClient,
      dest,
      writes: pending.map(toWrite),
      abortSignal,
    });
    for (const result of results) {
      if (result.status === 'written') {
        committed?.add(result.kiId);
      }
    }
    const failed = results.find((result) => result.status === 'failed');
    if (failed?.status === 'failed') {
      throw writeFailure(failed.kiId, failed.error);
    }
    const conflicted = pending.filter((_, index) => results[index].status === 'conflict');
    if (conflicted.length === 0) {
      return;
    }
    if (attempt >= WRITE_CONFLICT_RETRIES) {
      throw new KiConflictError(aiIndexId, conflicted[0].kiId);
    }
    pending = [];
    for (const item of conflicted) {
      const rebuilt = await rebuild(item);
      if (rebuilt) {
        pending.push(rebuilt);
      }
    }
  }
};

interface DerivedTombstone {
  kiId: string;
  /** The deleted KIs that the relationship links. */
  owners: string[];
  revision: KiRevision;
}

/** The tombstones of the relationships that link the KIs this batch deleted. */
const derivedTombstones = async (
  context: ApplyContext,
  owners: readonly string[]
): Promise<DerivedTombstone[]> => {
  const { esClient, aiIndexId, dest, abortSignal } = context;
  const ownersOf = new Map<string, string[]>();
  for (const owner of owners) {
    for (const kiId of await findLinkingRelationshipIds({
      esClient,
      dest,
      kiId: owner,
      abortSignal,
    })) {
      ownersOf.set(kiId, [...(ownersOf.get(kiId) ?? []), owner]);
    }
  }
  const derived: DerivedTombstone[] = [];
  for (const [kiId, linked] of ownersOf) {
    const revision = await findKiRevision({
      esClient,
      aiIndexId,
      dest,
      kiId,
      includeSource: true,
      abortSignal,
    });
    if (revision && stillLinksAnOwner(revision, linked)) {
      derived.push({ kiId, owners: linked, revision });
    }
  }
  return derived;
};

const stillLinksAnOwner = (revision: KiRevision, owners: readonly string[]): boolean =>
  !isKiDeleted(revision.source) &&
  ((revision.source.references as DreamedKiReference[] | undefined) ?? []).some(({ uri }) =>
    owners.some((owner) => uri === kiUri(owner))
  );

const rejectionOf = (
  operation: Operation,
  outcome: Outcome
): ApplyResult['rejected'][number] | undefined => {
  if (operation.op === 'delete') {
    if (outcome === 'rejected') {
      return {
        item: `delete ${operation.id}`,
        reason: "it has different permissions than this batch's memories",
      };
    }
    return outcome === 'person_edited'
      ? { item: `delete ${operation.id}`, reason: 'a person edited it' }
      : undefined;
  }
  return outcome === 'rejected'
    ? {
        item: rejectedItemOf(operation),
        reason: 'it has different permissions than its memories',
      }
    : undefined;
};

/**
 * Applies dreaming operations as one batch. The operations are planned in memory first: each KI is
 * read once, and a later operation on it builds on the earlier one's result. A real apply then
 * stores every changed KI in one bulk request that waits for a refresh. The tombstones of the
 * relationships linking the deleted KIs follow in a second one, for the KIs whose delete committed.
 * Dry runs stop after planning.
 */
export const applyOperations = async (
  context: ApplyContext,
  operations: readonly Operation[]
): Promise<ApplyResult> => {
  const { dryRun, written } = context;
  const plans = new Map<string, KiPlan>();
  const outcomes: Outcome[] = [];

  for (const [index, operation] of operations.entries()) {
    let plan = plans.get(operation.id);
    if (!plan) {
      plan = await readPlan(context, { kiId: operation.id });
      plans.set(operation.id, plan);
    }
    plan.steps.push(index);
    outcomes[index] = planStep(context, plan, operation);
  }

  const deletedOwners = (): string[] =>
    [...plans.values()]
      .filter(({ steps, state, revision }) => {
        const type = (revision?.source ?? state)?.type;
        return (
          typeof type === 'string' &&
          isDreamedKiType(type) &&
          steps.some((step) => operations[step].op === 'delete' && outcomes[step] === 'deleted')
        );
      })
      .map(({ kiId }) => kiId);

  if (dryRun) {
    for (const plan of plans.values()) {
      if (plan.change === 'deleted') {
        dryRun.set(plan.kiId, { change: 'deleted' });
      } else if (plan.change) {
        dryRun.set(plan.kiId, { change: plan.change, ki: plan.state });
      }
    }
    for (const owner of deletedOwners()) {
      for (const relationshipId of await findLinkingRelationshipIds({
        esClient: context.esClient,
        dest: context.dest,
        kiId: owner,
        abortSignal: context.abortSignal,
      })) {
        dryRun.set(relationshipId, { change: 'deleted' });
      }
    }
  } else {
    const rebuild = async (plan: KiPlan): Promise<KiPlan | undefined> => {
      const fresh = await readPlan(context, plan);
      for (const step of plan.steps) {
        fresh.steps.push(step);
        outcomes[step] = planStep(context, fresh, operations[step]);
      }
      Object.assign(plan, { change: undefined }, fresh);
      return hasWrite(plan) ? plan : undefined;
    };
    const writes = [...plans.values()].filter(hasWrite);
    const committed = new Set<string>();
    let failure: unknown;
    try {
      await bulkWithRetries(context, writes, bulkWriteOf, rebuild, committed);
    } catch (error) {
      failure = error;
    }
    for (const plan of plans.values()) {
      if (
        plan.changed &&
        plan.state &&
        !isKiDeleted(plan.state) &&
        hasWrite(plan) &&
        (failure === undefined || committed.has(plan.kiId))
      ) {
        written?.set(plan.kiId, plan.state);
      }
    }

    if (failure !== undefined && context.abortSignal?.aborted) {
      throw failure;
    }
    const owners = deletedOwners().filter(
      (owner) =>
        failure === undefined ||
        committed.has(owner) ||
        (wasDeleted(plans.get(owner)!) && !hasWrite(plans.get(owner)!))
    );
    let cascadeFailure: unknown;
    try {
      const derived = await derivedTombstones(context, owners);
      await bulkWithRetries(
        context,
        derived,
        ({ kiId, revision }) => ({
          kiId,
          document: tombstoneOf(revision.source, kiId, context.writer, context.dest),
          existing: revision,
        }),
        async (item) => {
          const revision = await findKiRevision({
            esClient: context.esClient,
            aiIndexId: context.aiIndexId,
            dest: context.dest,
            kiId: item.kiId,
            includeSource: true,
            abortSignal: context.abortSignal,
          });
          return revision && stillLinksAnOwner(revision, item.owners)
            ? { ...item, revision }
            : undefined;
        }
      );
    } catch (error) {
      cascadeFailure = error;
    }
    if (failure !== undefined && cascadeFailure !== undefined) {
      throw new AggregateError(
        [failure, cascadeFailure],
        `${(failure as Error).message}; the cleanup of the linked relationships also failed: ${
          (cascadeFailure as Error).message
        }`
      );
    }
    if (failure !== undefined || cascadeFailure !== undefined) {
      throw failure ?? cascadeFailure;
    }
  }

  const result: ApplyResult = {
    created: 0,
    updated: 0,
    deleted: 0,
    rejected: [],
  };
  for (const [index, operation] of operations.entries()) {
    const outcome = outcomes[index];
    const rejection = rejectionOf(operation, outcome);
    if (rejection) {
      result.rejected.push(rejection);
    } else if (outcome === 'created' || outcome === 'updated' || outcome === 'deleted') {
      result[outcome] += 1;
    }
  }
  return result;
};
