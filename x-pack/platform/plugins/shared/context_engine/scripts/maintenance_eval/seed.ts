/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import type { Client } from '@elastic/elasticsearch';
import {
  AI_INDEX_DREAMING_PATH,
  AI_INDEX_INTERNAL_API_VERSION,
  SESSION_MEMORY_FORGET_PATH,
  SESSION_MEMORY_REMEMBER_PATH,
} from '../../common/constants';
import {
  EDITED_BY_ATTRIBUTE,
  LAST_SEEN_AT_ATTRIBUTE,
  OCCURRENCES_ATTRIBUTE,
  RELATIONSHIP_KEY_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  RELATIONSHIP_RELATION_ATTRIBUTE,
  type AiIndexDreamingConfig,
  type GetAiIndexDreamingResponse,
  type MaintenanceConfidence,
  type MaintenanceConflictPolicy,
  type MaintenanceConflictResolution,
  type MaintenanceConflictWinner,
  type MaintenanceMode,
  type MaintenanceTiePolicy,
} from '../../common/dreaming';
import type { AiIndexHttpItem } from '../../common/http_api/ai_indices';
import {
  CASE_KIS,
  CASE_MEMORIES,
  CASE_RELATIONSHIPS,
  FORGET,
  GOLD_VALUES,
  type CaseKi,
  type CaseRelationship,
  type CaseSource,
} from './cases';
import {
  aiIndexPath,
  destOf,
  logLine,
  readJson,
  restoreDreamedKis,
  waitForIdle,
  writeJson,
  type DumpedKi,
  type KibanaCall,
  type KiDump,
  type SessionMemoriesFile,
} from './helpers';
import { dumpStore, relationshipIdOf, relationshipKeyOf, textOf } from './store';

const TEMPLATE_FILE = path.resolve(
  __dirname,
  '../../server/dreaming/templates/personal_assistant.json'
);
const SESSION_MEMORY_INDEX = '.context-engine-session-memory';
const SYSTEM_ORIGIN = { headers: { 'x-elastic-product-origin': 'kibana' } };
const POLL_MS = 2000;
const WAIT_MS = 120_000;
const SEEDED_PREFIX = 'seeded:';
const MISSING_PREFIX = 'missing:';
const TURN_PREFIX = 'turn:';
const KI_PREFIX = 'ki://';
const CASE_SESSION = 'maint-eval-session';
const CASE_WRITER = 'workflow://maintenance-eval-seed';

export interface SeedInputs {
  dumpPath: string;
  memoriesPath: string;
}

export interface SeedManifest {
  aiIndexId: string;
  dest: string;
  space: string;
  seededAt: string;
  dumpPath: string;
  memoriesPath: string;
  memoryIds: Record<string, string>;
  forgottenIds: string[];
  seededKiIds: string[];
  seededRelationshipIds: string[];
}

interface StoredRevision {
  '@timestamp': string;
  id: string;
  deleted_at?: string;
}

const dreamingPathOf = (aiIndexId: string): string =>
  AI_INDEX_DREAMING_PATH.replace('{aiIndexId}', encodeURIComponent(aiIndexId));

export const configureMaintenance = async (
  kibana: KibanaCall,
  aiIndexId: string,
  connectorId: string | undefined,
  options: {
    mode?: MaintenanceMode;
    batchSize: number;
    conflictResolution?: string;
    conflictPolicy?: string;
    conflictWinner?: string;
    minConfidence?: string;
    onTie?: string;
  }
): Promise<{ maintenanceWorkflowId: string }> => {
  const template = readJson<{ dreaming: Partial<AiIndexDreamingConfig> }>(TEMPLATE_FILE);
  const nextDreaming: AiIndexDreamingConfig = {
    ...template.dreaming,
    enabled: true,
    schedule: { interval: '7d' },
    ...(connectorId && { connector_id: connectorId }),
    maintenance: {
      enabled: true,
      mode: options.mode ?? 'apply',
      schedule: { interval: '7d' },
      sweep_size: options.batchSize,
      ...(options.conflictResolution && {
        conflict_resolution: options.conflictResolution as MaintenanceConflictResolution,
      }),
      ...(options.conflictPolicy && {
        conflict_policy: options.conflictPolicy as MaintenanceConflictPolicy,
      }),
      ...(options.conflictWinner && {
        conflict_winner: options.conflictWinner as MaintenanceConflictWinner,
      }),
      ...(options.minConfidence && {
        min_confidence: options.minConfidence as MaintenanceConfidence,
      }),
      ...(options.onTie && {
        on_tie: options.onTie as MaintenanceTiePolicy,
      }),
    },
  };

  await kibana<GetAiIndexDreamingResponse>('PUT', dreamingPathOf(aiIndexId), nextDreaming, {
    apiVersion: AI_INDEX_INTERNAL_API_VERSION,
    timeoutMs: WAIT_MS,
  });
  const { data: aiIndex } = await kibana<AiIndexHttpItem>('GET', aiIndexPath(aiIndexId));
  await sleep(1500);
  for (const { value } of aiIndex.automations ?? []) {
    await kibana(
      'POST',
      `/api/workflows/workflow/${encodeURIComponent(value)}/executions/cancel`,
      undefined,
      { allowStatuses: [404] }
    );
    await waitForIdle(kibana, value, WAIT_MS * 5);
  }
  const maintenanceWorkflowId = (aiIndex.automations ?? [])
    .map(({ value }) => value)
    .find((id) => id.startsWith('system-context-engine-maintenance-'));
  if (!maintenanceWorkflowId) {
    throw new Error(`Enabling maintenance on ${aiIndexId} did not attach a maintenance workflow`);
  }
  return { maintenanceWorkflowId };
};

const ensureAiIndex = async (
  kibana: KibanaCall,
  aiIndexId: string,
  dest: string
): Promise<void> => {
  const { data: settings } = await kibana<{
    settings: Record<string, { isOverridden?: boolean }>;
  }>('GET', '/internal/kibana/settings');
  if (!settings.settings['contextEngine:enabled']?.isOverridden) {
    await kibana('POST', '/internal/kibana/settings', {
      changes: { 'contextEngine:enabled': true },
    });
  }
  await kibana('POST', '/internal/kibana/global_settings', {
    changes: { 'contextEngine:memoryEnabled': true },
  });

  const existing = await kibana<AiIndexHttpItem>('GET', aiIndexPath(aiIndexId), undefined, {
    allowStatuses: [404],
  });
  await kibana(
    'PUT',
    aiIndexPath(aiIndexId),
    {
      description: 'Memory maintenance eval: LongMemEval facts and hand-written cases.',
      dest: { type: 'index', value: dest },
      sources: existing.status === 404 ? [] : (existing.data.sources ?? []),
      automations: existing.status === 404 ? [] : (existing.data.automations ?? []),
      traces: [],
    },
    { timeoutMs: WAIT_MS }
  );
};

const latestRevisions = async (
  esClient: Client,
  ids: string[]
): Promise<Map<string, StoredRevision>> => {
  const response = await esClient.search<StoredRevision>(
    {
      index: SESSION_MEMORY_INDEX,
      size: ids.length * 3,
      query: { terms: { id: ids } },
      sort: [{ '@timestamp': 'desc' }],
    },
    SYSTEM_ORIGIN
  );
  const latest = new Map<string, StoredRevision>();
  for (const { _source: source } of response.hits.hits) {
    if (source && !latest.has(source.id)) {
      latest.set(source.id, source);
    }
  }
  return latest;
};

const waitForMemories = async (
  esClient: Client,
  ids: string[],
  done: (revision: StoredRevision | undefined) => boolean,
  what: string
): Promise<void> => {
  if (ids.length === 0) {
    return;
  }
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const latest = await latestRevisions(esClient, ids);
    const pending = ids.filter((id) => !done(latest.get(id)));
    if (pending.length === 0) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`${pending.length} session memories are not ${what}: ${pending.join(', ')}`);
    }
    await sleep(POLL_MS);
  }
};

const remember = async (
  kibana: KibanaCall,
  aiIndexId: string,
  sessionId: string,
  content: string
): Promise<string> => {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const { status, data } = await kibana<{ id: string }>(
      'POST',
      SESSION_MEMORY_REMEMBER_PATH,
      { session_id: sessionId, content, ai_index_ids: [aiIndexId] },
      { allowStatuses: [429] }
    );
    if (status !== 429) {
      return data.id;
    }
    if (Date.now() > deadline) {
      throw new Error('Session memory writes stayed at capacity');
    }
    await sleep(POLL_MS);
  }
};

/** Reads baseline dreamed KIs from either a single JSON dump file or a dreaming-eval run folder (`samples/* /kis.json`). */
export const readBaselineKis = (dumpPath: string): DumpedKi[] => {
  const stat = fs.statSync(dumpPath);
  if (stat.isDirectory()) {
    const samplesDir = path.join(dumpPath, 'samples');
    const kis = new Map<string, DumpedKi>();
    for (const sample of fs.readdirSync(samplesDir).sort()) {
      const file = path.join(samplesDir, sample, 'kis.json');
      if (fs.existsSync(file)) {
        readJson<KiDump>(file).kis.forEach((ki) => kis.set(ki.id, ki));
      }
    }
    return [...kis.values()];
  }
  const parsed = readJson<KiDump | DumpedKi[]>(dumpPath);
  return Array.isArray(parsed) ? parsed : parsed.kis;
};

const checkGoldValues = (kis: DumpedKi[]): void => {
  const text = kis.map(textOf).join('\n');
  const absent = GOLD_VALUES.filter((value) => !text.includes(value));
  if (absent.length > 0) {
    throw new Error(`Gold values no seeded item states: ${absent.join(', ')}`);
  }
};

const seededMemoryIdsOf = (kis: DumpedKi[]): string[] => [
  ...new Set(
    kis.flatMap(({ references }) =>
      (references ?? [])
        .filter(({ uri, relation }) => relation === 'derived_from' && uri.startsWith(KI_PREFIX))
        .map(({ uri }) => uri.slice(KI_PREFIX.length))
    )
  ),
];

const uriOf = (source: CaseSource, memoryIds: Record<string, string>): string => {
  if (source.startsWith(MISSING_PREFIX)) {
    return `session-memory://${source.slice(MISSING_PREFIX.length)}`;
  }
  if (source.startsWith(TURN_PREFIX)) {
    return `session://${source.slice(TURN_PREFIX.length)}`;
  }
  const id = memoryIds[source];
  if (!id) {
    throw new Error(`No session memory was written for "${source}"`);
  }
  return `session-memory://${id}`;
};

const permissionsFor = (space: string) => ({
  kibana: { privileges: [{ space }] },
});

const provenance = () => ({
  provenance: {
    created_by: { uri: CASE_WRITER, metadata: {} },
    updated_by: { uri: CASE_WRITER, metadata: {} },
  },
  lifecycle: { status: 'active' },
});

const buildCaseKi = (
  spec: CaseKi,
  memoryIds: Record<string, string>,
  space: string,
  now: string
): DumpedKi => ({
  id: spec.id,
  type: spec.type,
  title: spec.title,
  content: spec.content,
  attributes: {
    [OCCURRENCES_ATTRIBUTE]: spec.occurrences ?? 1,
    [LAST_SEEN_AT_ATTRIBUTE]: spec.lastSeenAt,
    ...(spec.personEdited && { [EDITED_BY_ATTRIBUTE]: 'u_maintenance_eval' }),
  },
  references: spec.sources.map((source) => ({
    uri: uriOf(source, memoryIds),
    relation: 'derived_from',
  })),
  ...(spec.userId && { user_id: spec.userId }),
  '@timestamp': now,
  updated_at: now,
  governance: provenance(),
  permissions: permissionsFor(space),
});

const buildCaseRelationship = (
  spec: CaseRelationship,
  titles: Map<string, string>,
  space: string,
  now: string
): DumpedKi => {
  const key = relationshipKeyOf(spec);
  const title = `${titles.get(spec.from) ?? spec.from} ${spec.relation} ${
    titles.get(spec.to) ?? spec.to
  }`;
  return {
    id: relationshipIdOf(spec),
    type: RELATIONSHIP_KI_TYPE,
    title,
    content: title,
    attributes: {
      [RELATIONSHIP_KEY_ATTRIBUTE]: key,
      [RELATIONSHIP_RELATION_ATTRIBUTE]: spec.relation,
    },
    references: [
      { uri: `${KI_PREFIX}${spec.from}`, relation: 'relates_to', description: 'from' },
      { uri: `${KI_PREFIX}${spec.to}`, relation: 'relates_to', description: 'to' },
    ],
    '@timestamp': now,
    updated_at: now,
    governance: provenance(),
    ...(!spec.open && { permissions: permissionsFor(space) }),
  };
};

const rewriteSeededKi = (
  ki: DumpedKi,
  memoryIds: Record<string, string>,
  space: string
): DumpedKi => ({
  ...ki,
  references: (ki.references ?? []).map((reference) =>
    reference.relation === 'derived_from' && reference.uri.startsWith(KI_PREFIX)
      ? {
          ...reference,
          uri: uriOf(`${SEEDED_PREFIX}${reference.uri.slice(KI_PREFIX.length)}`, memoryIds),
        }
      : reference
  ),
  permissions: permissionsFor(space),
});

export const seedMaintenanceCases = async ({
  esClient,
  kibana,
  aiIndexId,
  space,
  connectorId,
  batchSize,
  conflictResolution,
  inputs,
  outDir,
}: {
  esClient: Client;
  kibana: KibanaCall;
  aiIndexId: string;
  space: string;
  connectorId?: string;
  batchSize: number;
  conflictResolution?: string;
  inputs: SeedInputs;
  outDir: string;
}): Promise<SeedManifest> => {
  const dest = destOf(aiIndexId);
  const rawSeeded = readBaselineKis(inputs.dumpPath);
  checkGoldValues(rawSeeded);

  const neededSeeded = new Set([
    ...seededMemoryIdsOf(rawSeeded),
    ...FORGET.seeded,
    ...CASE_KIS.flatMap(({ sources }) => sources)
      .filter((source) => source.startsWith(SEEDED_PREFIX))
      .map((source) => source.slice(SEEDED_PREFIX.length)),
  ]);
  const { memories } = readJson<SessionMemoriesFile>(inputs.memoriesPath);
  const seededMemories = Object.values(memories)
    .flat()
    .filter(({ id }) => neededSeeded.has(id));
  const missing = [...neededSeeded].filter((id) => !seededMemories.some((m) => m.id === id));
  if (missing.length > 0) {
    throw new Error(
      `Seeded items cite memories ${inputs.memoriesPath} lacks: ${missing.join(', ')}`
    );
  }

  await ensureAiIndex(kibana, aiIndexId, dest);
  await configureMaintenance(kibana, aiIndexId, connectorId, {
    mode: 'report',
    batchSize,
    conflictResolution,
  });

  logLine(
    `Writing ${seededMemories.length} baseline session memories + ${CASE_MEMORIES.length} case memories...`
  );
  const memoryIds: Record<string, string> = {};
  for (const memory of seededMemories) {
    memoryIds[`${SEEDED_PREFIX}${memory.id}`] = await remember(
      kibana,
      aiIndexId,
      memory.conversation,
      [memory.title, memory.description, memory.content].join('\n\n')
    );
  }
  for (const { key, content } of CASE_MEMORIES) {
    memoryIds[key] = await remember(kibana, aiIndexId, CASE_SESSION, content);
  }
  const writtenIds = Object.values(memoryIds);
  await waitForMemories(esClient, writtenIds, (revision) => revision !== undefined, 'written');

  const now = new Date().toISOString();
  const baselineKis = rawSeeded.map((ki) => rewriteSeededKi(ki, memoryIds, space));
  const caseKis = CASE_KIS.map((spec) => buildCaseKi(spec, memoryIds, space, now));
  const titles = new Map([...baselineKis, ...caseKis].map(({ id, title }) => [id, title ?? id]));
  const caseRelationships = CASE_RELATIONSHIPS.map((spec) =>
    buildCaseRelationship(spec, titles, space, now)
  );

  logLine(
    `Indexing ${baselineKis.length} baseline KIs + ${caseKis.length} case KIs + ${caseRelationships.length} relationships to ${dest}...`
  );
  await restoreDreamedKis(
    esClient,
    dest,
    [...baselineKis, ...caseKis, ...caseRelationships],
    space
  );

  const forgottenIds = [
    ...FORGET.memories.map((key) => memoryIds[key]),
    ...FORGET.seeded.map((id) => memoryIds[`${SEEDED_PREFIX}${id}`]),
  ];
  await kibana('POST', SESSION_MEMORY_FORGET_PATH, { ids: forgottenIds });
  await waitForMemories(
    esClient,
    forgottenIds,
    (revision) => revision?.deleted_at !== undefined,
    'forgotten'
  );
  await esClient.indices.refresh({ index: dest });

  const seededKis = await dumpStore(esClient, dest);
  writeJson(path.join(outDir, 'seeded.json'), {
    aiIndexId,
    dest,
    dumpedAt: new Date().toISOString(),
    kis: seededKis,
  });

  const manifest: SeedManifest = {
    aiIndexId,
    dest,
    space,
    seededAt: now,
    dumpPath: inputs.dumpPath,
    memoriesPath: inputs.memoriesPath,
    memoryIds,
    forgottenIds,
    seededKiIds: caseKis.map(({ id }) => id),
    seededRelationshipIds: caseRelationships.map(({ id }) => id),
  };
  writeJson(path.join(outDir, 'manifest.json'), manifest);
  logLine(`Seeded ${seededKis.length} KIs, forgot ${forgottenIds.length} memories.`);
  return manifest;
};
