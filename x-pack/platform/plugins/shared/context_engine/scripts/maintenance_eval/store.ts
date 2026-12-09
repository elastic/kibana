/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client, estypes } from '@elastic/elasticsearch';
import { relationshipId, relationshipKey } from '../../server/dreaming/ids';
import type { CaseRelationship } from './cases';
import { DREAMED_KIS_QUERY, type DumpedKi } from './helpers';

const PAGE = 1000;
const KI_PREFIX = 'ki://';

export const relationshipKeyOf = ({ from, relation, to }: CaseRelationship): string =>
  relationshipKey(from, relation, to);

export const relationshipIdOf = (link: CaseRelationship): string =>
  relationshipId(relationshipKeyOf(link));

/** Every fact, entity and relationship of the AI index, deleted ones included. */
export const dumpStore = async (esClient: Client, dest: string): Promise<DumpedKi[]> => {
  await esClient.indices.refresh({ index: dest });
  const kis: DumpedKi[] = [];
  let searchAfter: estypes.SortResults | undefined;
  for (;;) {
    const response = await esClient.search<DumpedKi>({
      index: dest,
      size: PAGE,
      sort: [{ id: 'asc' }],
      ...(searchAfter && { search_after: searchAfter }),
      query: DREAMED_KIS_QUERY,
    });
    const hits = response.hits.hits;
    kis.push(...hits.flatMap(({ _source: source }) => (source ? [source] : [])));
    if (hits.length < PAGE) {
      return kis;
    }
    searchAfter = hits[hits.length - 1].sort;
  }
};

export const isDeleted = (ki: DumpedKi | undefined): boolean =>
  ki?.governance?.lifecycle?.status === 'deleted';

export const isLive = (ki: DumpedKi | undefined): ki is DumpedKi =>
  ki !== undefined && !isDeleted(ki);

export const textOf = ({ title, description, content }: DumpedKi): string =>
  [title, description, content].filter(Boolean).join('\n');

/** A store snapshot with lookups by id and by the items a live item supersedes. */
export class Store {
  readonly byId: Map<string, DumpedKi>;
  private readonly supersededBy = new Map<string, string>();

  constructor(public readonly kis: DumpedKi[]) {
    this.byId = new Map(kis.map((ki) => [ki.id, ki]));
    for (const ki of kis.filter(isLive)) {
      for (const { uri, relation } of ki.references ?? []) {
        if (relation === 'supersedes' && uri.startsWith(KI_PREFIX)) {
          this.supersededBy.set(uri.slice(KI_PREFIX.length), ki.id);
        }
      }
    }
  }

  live(id: string): DumpedKi | undefined {
    const ki = this.byId.get(id);
    return isLive(ki) ? ki : undefined;
  }

  /** The live item that holds `id`: itself, or what it was merged into, followed to the end. */
  holderOf(id: string): DumpedKi | undefined {
    const seen = new Set<string>();
    let current = id;
    while (!seen.has(current)) {
      seen.add(current);
      const ki = this.live(current);
      if (ki) {
        return ki;
      }
      const next = this.supersededBy.get(current);
      if (!next) {
        return undefined;
      }
      current = next;
    }
    return undefined;
  }

  liveText(): string {
    return this.kis.filter(isLive).map(textOf).join('\n');
  }
}

/** The ids whose document differs between two snapshots, added and removed ones included. */
export const changedIds = (before: DumpedKi[], after: DumpedKi[]): string[] => {
  const json = (kis: DumpedKi[]) => new Map(kis.map((ki) => [ki.id, JSON.stringify(ki)]));
  const a = json(before);
  const b = json(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => a.get(id) !== b.get(id)).sort();
};
