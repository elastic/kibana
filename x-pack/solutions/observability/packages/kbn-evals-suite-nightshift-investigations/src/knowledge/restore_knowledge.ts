/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from '@elastic/elasticsearch';
import type { estypes } from '@elastic/elasticsearch';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  DECISION_TREE_AI_INDEX_DEST,
  MEMORY_INDEX,
  WIKI_AI_INDEX_DEST,
} from '@kbn/nightshift-investigations-plugin/common';

/** Each knowledge switch and the index its system stores everything in, in canonical order. */
export const KNOWLEDGE_INDICES = {
  memory: MEMORY_INDEX,
  wiki: WIKI_AI_INDEX_DEST,
  'decision-trees': DECISION_TREE_AI_INDEX_DEST,
} as const;

export type KnowledgeSystem = keyof typeof KNOWLEDGE_INDICES;
const systemsInOrder = Object.keys(KNOWLEDGE_INDICES) as KnowledgeSystem[];

/** Pre-rename Wiki index (#303544); read as a fallback while source clusters still store pages there. */
export const LEGACY_WIKI_AI_INDEX_DEST = 'ai-index-idx-nightshift-cortex';

const SPACE_ID_FIELD = 'attributes.space_id';
const BULK_CHUNK_SIZE = 100;

/** `NIGHTSHIFT_KNOWLEDGE`, as the scout hook validated and exported it. */
export const selectedKnowledge = (value = process.env.NIGHTSHIFT_KNOWLEDGE): KnowledgeSystem[] => {
  const requested = new Set((value ?? '').split(',').map((each) => each.trim()));
  requested.delete('');
  const unknown = [...requested].filter((each) => !Object.hasOwn(KNOWLEDGE_INDICES, each));
  if (unknown.length > 0) {
    throw new Error(`Unknown NIGHTSHIFT_KNOWLEDGE systems: ${unknown.join(', ')}`);
  }
  return systemsInOrder.filter((each) => requested.has(each));
};

/**
 * Moves a stored document into the eval's space: its id and `attributes.space_id` both name it.
 * Also rewrites pre-rename Cortex page ids (`cortex_<type>_<slug>`) and `'cortex'` tags to Wiki
 * (`wiki_<type>_<slug>` and `'wiki'`) so `createWikiPageStore` and `materializeWiki` read them.
 */
export const toTargetSpace = (
  hit: { _id: string; _source: Record<string, unknown> },
  sourceSpaceId: string,
  targetSpaceId: string
): { id: string; source: Record<string, unknown> } => {
  const prefix = `${sourceSpaceId}:`;
  const rawPageId = hit._id.startsWith(prefix) ? hit._id.slice(prefix.length) : hit._id;
  const pageId = rawPageId.startsWith('cortex_') ? `wiki_${rawPageId.slice(7)}` : rawPageId;
  const id =
    hit._id.startsWith(prefix) || rawPageId !== pageId ? `${targetSpaceId}:${pageId}` : hit._id;
  const attributes = (hit._source.attributes ?? {}) as Record<string, unknown>;
  const tags = Array.isArray(hit._source.tags)
    ? hit._source.tags.map((tag) => (tag === 'cortex' ? 'wiki' : tag))
    : undefined;
  return {
    id,
    source: {
      ...hit._source,
      ...(tags ? { tags } : {}),
      attributes: { ...attributes, space_id: targetSpaceId },
    },
  };
};

const inSpace = (spaceId: string): estypes.QueryDslQueryContainer => ({
  term: { [SPACE_ID_FIELD]: spaceId },
});

const isIndexNotFound = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'statusCode' in error &&
  (error as { statusCode?: number }).statusCode === 404;

interface KnowledgeHit {
  _id: string;
  _source: Record<string, unknown>;
}

/** Knowledge read from one space of a source, before it is moved into the eval's space. */
interface KnowledgeDump {
  /** Where it came from, as the scores record it. */
  source: string;
  spaceId: string;
  capturedAt?: string;
  hits: Map<KnowledgeSystem, KnowledgeHit[]>;
}

const readSpace = async (source: Client, index: string, spaceId: string) => {
  const hits: KnowledgeHit[] = [];
  for await (const response of source.helpers.scrollSearch<Record<string, unknown>>({
    index,
    query: inSpace(spaceId),
    size: 500,
    // Embeddings are recomputed on write, by the eval cluster's own inference endpoint.
    _source_excludes: ['_inference_fields'],
  })) {
    for (const hit of response.body.hits.hits) {
      if (hit._id && hit._source) hits.push({ _id: hit._id, _source: hit._source });
    }
  }
  return hits;
};

const readSystem = async (source: Client, system: KnowledgeSystem, spaceId: string) => {
  try {
    const hits = await readSpace(source, KNOWLEDGE_INDICES[system], spaceId);
    if (hits.length > 0 || system !== 'wiki') return hits;
  } catch (error) {
    if (system !== 'wiki' || !isIndexNotFound(error)) throw error;
  }
  return readSpace(source, LEGACY_WIKI_AI_INDEX_DEST, spaceId);
};

const writeAll = async (
  esClient: Client,
  index: string,
  docs: Array<{ id: string; source: Record<string, unknown> }>
) => {
  for (let start = 0; start < docs.length; start += BULK_CHUNK_SIZE) {
    const chunk = docs.slice(start, start + BULK_CHUNK_SIZE);
    const response = await esClient.bulk({
      operations: chunk.flatMap(({ id, source }) => [
        { index: { _index: index, _id: id } },
        source,
      ]),
    });
    const failed = response.items.find((item) => item.index?.error);
    if (failed) {
      throw new Error(
        `Restoring ${index} failed for ${failed.index?._id}: ${JSON.stringify(failed.index?.error)}`
      );
    }
  }
  await esClient.indices.refresh({ index });
};

const timestamp = lazySchema(() => z.iso.datetime({ offset: true }));
const instant = (value: unknown, field: string): number => {
  const parsed = timestamp.safeParse(value);
  if (!parsed.success || !Number.isFinite(Date.parse(parsed.data))) {
    throw new Error(`Invalid ${field}: expected an ISO timestamp with a time zone`);
  }
  return Date.parse(parsed.data);
};

const newestTimestamp = (hits: KnowledgeHit[]): string => {
  let newest = '';
  let latest = -Infinity;
  for (const { _source: source } of hits) {
    const time = instant(source['@timestamp'], 'knowledge @timestamp');
    if (time > latest) {
      latest = time;
      newest = String(source['@timestamp']);
    }
  }
  return newest;
};

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const manifestSchema = lazySchema(() =>
  z.object({
    version: z.literal(1),
    capturedAt: timestamp,
    spaceId: z.string().min(1),
    sha256: z.record(z.enum(['memory', 'wiki', 'decision-trees']), z.string().length(64)),
  })
);

/** A snapshot holds one `<system>.jsonl` per knowledge system. */
export const snapshotFile = (dir: string, system: KnowledgeSystem): string =>
  join(dir, `${system}.jsonl`);

/** Reads one system's documents from a snapshot: one `{ "_id", "_source" }` object per line. */
const readSnapshotSystem = (
  dir: string,
  system: KnowledgeSystem,
  expected: string
): KnowledgeHit[] => {
  const file = snapshotFile(dir, system);
  const contents = readFileSync(file, 'utf8');
  if (digest(contents) !== expected) throw new Error(`Checksum mismatch for ${system}`);
  return contents.split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    const doc = JSON.parse(line);
    if (
      typeof doc?._id !== 'string' ||
      !doc._id ||
      typeof doc._source !== 'object' ||
      !doc._source ||
      Array.isArray(doc._source)
    ) {
      throw new Error(`${file}:${index + 1} is not an { "_id", "_source" } document`);
    }
    const { _inference_fields: _embeddings, ...source } = doc._source;
    return [{ _id: doc._id, _source: source }];
  });
};

const readSnapshotKnowledge = (dir: string, systems: KnowledgeSystem[]): KnowledgeDump => {
  const manifest = manifestSchema.parse(
    JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  );
  const { capturedAt, spaceId, sha256 } = manifest;
  const cutoff = instant(capturedAt, 'manifest.capturedAt');
  const hits = new Map<KnowledgeSystem, KnowledgeHit[]>();
  for (const system of systems) {
    const docs = readSnapshotSystem(dir, system, sha256[system]);
    const ids = new Set<string>();
    for (const doc of docs) {
      const attributes = doc._source.attributes as { space_id?: string } | undefined;
      if (attributes?.space_id !== spaceId)
        throw new Error('Snapshot mixes spaces or omits space_id');
      if (instant(doc._source['@timestamp'], 'knowledge @timestamp') > cutoff) {
        throw new Error(`Snapshot contains ${system} newer than its capture time`);
      }
      const { id } = toTargetSpace(doc, spaceId, 'default');
      if (ids.has(id)) throw new Error(`Duplicate snapshot document in ${system}`);
      ids.add(id);
    }
    hits.set(system, docs);
  }
  return {
    source: `snapshot:${digest(JSON.stringify(manifest))}`,
    capturedAt,
    spaceId,
    hits,
  };
};

const readLiveKnowledge = async (
  systems: KnowledgeSystem[],
  env: NodeJS.ProcessEnv,
  createSourceClient: (url: string, apiKey: string) => Client
): Promise<KnowledgeDump> => {
  const { NIGHTSHIFT_KNOWLEDGE_ES_URL: url, NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: apiKey } = env;
  const spaceId = env.NIGHTSHIFT_KNOWLEDGE_SPACE_ID || 'default';
  if (!url || !apiKey) {
    throw new Error(
      'NIGHTSHIFT_KNOWLEDGE requires NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR, or NIGHTSHIFT_KNOWLEDGE_ES_URL and NIGHTSHIFT_KNOWLEDGE_ES_API_KEY'
    );
  }
  const source = createSourceClient(url, apiKey);
  const hits = new Map<KnowledgeSystem, KnowledgeHit[]>();
  try {
    for (const system of systems) {
      hits.set(system, await readSystem(source, system, spaceId));
    }
  } finally {
    await source.close();
  }
  return { source: `${new URL(url).host}/${spaceId}`, spaceId, hits };
};

/** One scroll freezes all three indices together; use export completion as a conservative cutoff. */
export const captureKnowledge = async ({
  source,
  spaceId,
}: {
  source: Client;
  spaceId: string;
}) => {
  const indices: string[] = [...Object.values(KNOWLEDGE_INDICES), LEGACY_WIKI_AI_INDEX_DEST];
  const byIndex = new Map(indices.map((index) => [index, [] as KnowledgeHit[]]));
  for await (const { body } of source.helpers.scrollSearch<Record<string, unknown>>({
    index: indices,
    ignore_unavailable: true,
    allow_partial_search_results: false,
    query: inSpace(spaceId),
    size: 500,
    _source_excludes: ['_inference_fields'],
  })) {
    if (body.timed_out || body._shards.failed) throw new Error('Incomplete knowledge export');
    for (const { _index, _id, _source } of body.hits.hits) {
      const docs = byIndex.get(_index);
      if (!docs || !_id || !_source) throw new Error('Unexpected knowledge hit');
      docs.push({ _id, _source });
    }
  }
  const capturedAt = new Date().toISOString();
  const sha256: Record<string, string> = {};
  const files = new Map<KnowledgeSystem, string>();
  for (const system of systemsInOrder) {
    let docs = byIndex.get(KNOWLEDGE_INDICES[system]) ?? [];
    if (system === 'wiki' && !docs.length) docs = byIndex.get(LEGACY_WIKI_AI_INDEX_DEST) ?? [];
    const jsonl = docs.map((doc) => JSON.stringify(doc) + '\n').join('');
    sha256[system] = digest(jsonl);
    files.set(system, jsonl);
  }
  if (![...files.values()].some(Boolean)) throw new Error('No knowledge to snapshot');
  const manifest = manifestSchema.parse({ version: 1, capturedAt, spaceId, sha256 });
  return { manifest, files };
};

/**
 * Knowledge written at or after a case's `metadata.alert_time` can hold what an investigation of
 * that very case learned, which would score the knowledge on its own answer.
 */
export const assertKnowledgePredatesCases = (
  newest: string,
  examples: ReadonlyArray<{ metadata: { case_id: string } & Record<string, unknown> }>
): void => {
  const cutoff = instant(newest, 'snapshot cutoff');
  const leaked = examples.filter(({ metadata: { case_id: caseId, alert_time: alertTime } }) => {
    return instant(alertTime, `metadata.alert_time for case ${caseId}`) <= cutoff;
  });
  if (leaked.length > 0) {
    throw new Error(
      `The knowledge cutoff ${newest} is at or after the alert of ${leaked.length} case(s) ` +
        `(${leaked
          .slice(0, 3)
          .map(({ metadata }) => metadata.case_id)
          .join(', ')}${leaked.length > 3 ? ', …' : ''}). ` +
        'Restore a knowledge snapshot taken before every case fired.'
    );
  }
};

/**
 * Replaces the eval space's knowledge with a source space's, for every selected system, before
 * the first example runs. Returns what was loaded, for the experiment's metadata.
 *
 * The source is the snapshot in `NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR` when set, else the live
 * cluster. Live knowledge is as it is now, so it can hold what an earlier investigation of a case
 * under test derived; cases with a `metadata.alert_time` fail the run when the knowledge is newer.
 */
export const restoreKnowledge = async ({
  esClient,
  log,
  examples = [],
  systems = selectedKnowledge(),
  targetSpaceId = 'default',
  env = process.env,
  createSourceClient = (url, apiKey) => new Client({ node: url, auth: { apiKey } }),
}: {
  esClient: Client;
  log: ToolingLog;
  examples?: ReadonlyArray<{ metadata: { case_id: string } & Record<string, unknown> }>;
  systems?: KnowledgeSystem[];
  targetSpaceId?: string;
  env?: NodeJS.ProcessEnv;
  createSourceClient?: (url: string, apiKey: string) => Client;
}): Promise<Record<string, string | number>> => {
  if (systems.length === 0) return { knowledge: 'none' };

  const snapshotDir = env.NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR;
  const dump = snapshotDir
    ? readSnapshotKnowledge(snapshotDir, systems)
    : await readLiveKnowledge(systems, env, createSourceClient);
  for (const [system, hits] of dump.hits) {
    if (hits.length === 0) {
      throw new Error(`The knowledge source has no ${system} documents in space ${dump.spaceId}`);
    }
  }
  if (dump.capturedAt) {
    if (!examples.length) throw new Error('A snapshot requires dated examples');
    assertKnowledgePredatesCases(dump.capturedAt, examples);
  } else {
    assertKnowledgePredatesCases(
      newestTimestamp([...dump.hits.values()].flat()),
      examples.filter(({ metadata }) => metadata.alert_time !== undefined)
    );
  }
  const metadata: Record<string, string | number> = {
    knowledge: systems.join(','),
    knowledge_source: dump.source,
    ...(dump.capturedAt ? { knowledge_captured_at: dump.capturedAt } : {}),
  };

  // A reused Scout stack keeps the previous run's knowledge. Clear every system, not only the
  // selected ones: decision trees run the Wiki runtime, which must not read an earlier run's pages.
  for (const index of Object.values(KNOWLEDGE_INDICES)) {
    const cleared = await esClient.deleteByQuery({
      index,
      query: inSpace(targetSpaceId),
      refresh: true,
      ignore_unavailable: true,
    });
    if (cleared.timed_out || cleared.failures?.length || cleared.version_conflicts) {
      throw new Error(`Incomplete cleanup of ${index}`);
    }
  }
  for (const [system, hits] of dump.hits) {
    await writeAll(
      esClient,
      KNOWLEDGE_INDICES[system],
      hits.map((hit) => toTargetSpace(hit, dump.spaceId, targetSpaceId))
    );
    const newest = newestTimestamp(hits);
    const key = `knowledge_${system.replace('-', '_')}`;
    metadata[`${key}_documents`] = hits.length;
    metadata[`${key}_newest`] = newest;
    log.info(
      `Restored ${hits.length} ${system} documents from ${metadata.knowledge_source} into space ${targetSpaceId} (newest ${newest})`
    );
  }
  return metadata;
};
