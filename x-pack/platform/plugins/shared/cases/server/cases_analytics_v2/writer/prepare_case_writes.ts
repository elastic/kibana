/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import { CASE_SAVED_OBJECT, MAX_OBSERVABLES_PER_CASE } from '../../../common/constants';
import type { CasePersistedAttributes, CaseSavedObject } from '../../common/types/case';
import { CASE_INDEX_NAME } from '../constants';
import { buildCaseDoc, type CaseAnalyticsDoc } from './case_doc_builder';
import { getObservablePreviews } from './observables_preview';

interface Revision {
  if_seq_no: number;
  if_primary_term: number;
}

interface CaseWrite {
  id: string;
  revision: Revision;
  document: CaseAnalyticsDoc & { observable_preview_hash: string };
}

const revisionOf = ({
  _seq_no,
  _primary_term,
}: {
  _seq_no?: number;
  _primary_term?: number;
}): Revision => {
  if (_seq_no == null || _primary_term == null) throw new Error('Missing .cases write revision');
  return { if_seq_no: _seq_no, if_primary_term: _primary_term };
};

export type CaseLocation = Pick<CaseSavedObject, 'id' | 'namespaces'>;
export const NO_STANDALONE_PREVIEW = 'none';

const readCases = async (
  client: SavedObjectsClientContract,
  cases: CaseLocation[],
  fields?: string[]
) => {
  const { saved_objects: results } = await client.bulkGet<CasePersistedAttributes>(
    cases.map(({ id, namespaces }) => ({
      type: CASE_SAVED_OBJECT,
      id,
      namespaces: [namespaces?.[0] ?? 'default'],
      ...(fields && { fields }),
    }))
  );
  if (results.length !== cases.length) throw new Error('Incomplete realtime case lookup');
  return results.flatMap((result) => {
    if (!isSavedObjectErrorResult(result)) return [result];
    if (result.error.statusCode === 404) return [];
    throw new Error(`Failed to read case ${result.id}: ${result.error.message}`);
  });
};

const readMirrors = async (es: ElasticsearchClient, ids: string[]) => {
  const { docs } = await es.mget<{ space_id?: string; observable_preview_hash?: string }>({
    index: CASE_INDEX_NAME,
    ids,
    _source: ['space_id', 'observable_preview_hash'],
  });
  if (docs.length !== ids.length) throw new Error('Incomplete .cases revision lookup');
  const mirrors = new Map<string, { revision: Revision; space: string; previewHash?: string }>();
  for (const doc of docs) {
    if ('error' in doc) throw new Error(`Failed to read .cases revision: ${doc.error.reason}`);
    if (doc.found)
      mirrors.set(doc._id, {
        revision: revisionOf(doc),
        space: doc._source?.space_id ?? 'default',
        previewHash: doc._source?.observable_preview_hash,
      });
  }
  return mirrors;
};

/** Revalidates delayed deletes against the authoritative case and the exact mirror revision. */
export const prepareCaseDeletes = async (
  es: ElasticsearchClient,
  client: SavedObjectsClientContract,
  ids: string[]
) => {
  const mirrors = await readMirrors(es, ids);
  const locations = Array.from(mirrors, ([id, { space }]) => ({ id, namespaces: [space] }));
  if (!locations.length) return [];
  const existing = new Set((await readCases(client, locations, ['owner'])).map(({ id }) => id));
  return Array.from(mirrors).flatMap(([id, { revision }]) =>
    existing.has(id) ? [] : [{ id, revision }]
  );
};

/** Fences each publication against deletes and other Kibana nodes, including when the mirror is initially absent. */
export const prepareCaseWrites = async (
  es: ElasticsearchClient,
  client: SavedObjectsClientContract,
  inputs: CaseLocation[],
  onlyChangedPreviews = false
): Promise<CaseWrite[]> => {
  // Capture the destination first. The live SO read below must not precede the revision that
  // protects its publication: an older hook (or PIT page) may run after a newer write.
  const mirrors = await readMirrors(
    es,
    inputs.map(({ id }) => id)
  );
  const missing = inputs.filter(({ id }) => !mirrors.has(id));
  const reserved = new Map<string, Revision>();
  if (missing.length) {
    // ES cannot compare-and-set against the *generation* of an absent document. Reserve a
    // revision with no case data, then verify the source is still present before publishing.
    // A concurrent delete invalidates the reservation even on a different Kibana node.
    const { items } = await es.bulk({
      operations: missing.flatMap(({ id, namespaces }) => [
        { create: { _index: CASE_INDEX_NAME, _id: id } },
        { mirror_reserved_at: new Date().toISOString(), space_id: namespaces?.[0] ?? 'default' },
      ]),
    });
    if (items.length !== missing.length) throw new Error('Incomplete .cases reservation response');
    items.forEach(({ create }, index) => {
      if (create?.status === 409) throw new Error('Concurrent .cases creation; rereading case');
      if (!create || create.error)
        throw new Error(`Failed to reserve .cases revision: ${create?.error?.reason}`);
      reserved.set(missing[index].id, revisionOf(create));
    });
  }
  const cases = await readCases(client, inputs);
  const live = new Set(cases.map(({ id }) => id));
  const abandoned = inputs.flatMap(({ id, namespaces }) => {
    if (live.has(id)) return [];
    const mirror = mirrors.get(id);
    const revision =
      reserved.get(id) ??
      (onlyChangedPreviews && mirror?.space === (namespaces?.[0] ?? 'default')
        ? mirror.revision
        : undefined);
    return revision ? [{ id, revision }] : [];
  });
  if (abandoned.length) {
    const cleanup = await es.bulk({
      operations: abandoned.map(({ id, revision }) => ({
        delete: { _index: CASE_INDEX_NAME, _id: id, ...revision },
      })),
    });
    if (
      cleanup.items.some(({ delete: item }) => item?.error && ![404, 409].includes(item.status))
    ) {
      throw new Error('Failed to release .cases reservation');
    }
  }
  const previews = await getObservablePreviews(client, cases);
  return cases.flatMap((so) => {
    const revision = reserved.get(so.id) ?? mirrors.get(so.id)?.revision;
    if (!revision) throw new Error(`Missing .cases revision for ${so.id}`);
    const room = Math.max(0, MAX_OBSERVABLES_PER_CASE - (so.attributes.observables?.length ?? 0));
    const oldest = (previews.get(so) ?? []).slice(0, room);
    const previewHash = oldest.length
      ? createHash('sha256').update(JSON.stringify(oldest)).digest('hex')
      : NO_STANDALONE_PREVIEW;
    if (onlyChangedPreviews && previewHash === mirrors.get(so.id)?.previewHash) return [];
    return [
      {
        id: so.id,
        revision,
        document: { ...buildCaseDoc(so, oldest), observable_preview_hash: previewHash },
      },
    ];
  });
};
