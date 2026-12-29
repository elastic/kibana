/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BulkResponse,
  GetResponse,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { StoredInvestigationAttachment } from '../../common/investigation_attachments';
import type { InvestigationAttachmentStorage } from './attachment_doc_service';

interface StoredEntry<TStored> {
  source: TStored;
  seqNo: number;
}

const conflict = () => Object.assign(new Error('version_conflict'), { statusCode: 409 });
/** What Elasticsearch's client throws for a get of a missing document. */
const notFound = () => Object.assign(new Error('not_found'), { statusCode: 404 });

const fieldValue = (id: string, source: object, field: string): string | undefined => {
  if (field === '_id') {
    return id;
  }
  const value = (source as Record<string, string | undefined>)[field];
  return typeof value === 'string' ? value : undefined;
};

const matches = (
  id: string,
  source: object,
  clause: QueryDslQueryContainer | undefined
): boolean => {
  if (clause?.term) {
    const [[field, value]] = Object.entries(clause.term);
    return fieldValue(id, source, field) === value;
  }
  if (clause?.terms) {
    const [[field, values]] = Object.entries(clause.terms);
    const actual = fieldValue(id, source, field);
    return Array.isArray(values) && actual !== undefined && values.includes(actual);
  }
  if (clause?.bool) {
    const { filter = [], should = [] } = clause.bool;
    const filters = Array.isArray(filter) ? filter : [filter];
    const shoulds = Array.isArray(should) ? should : [should];
    return (
      filters.every((inner) => matches(id, source, inner)) &&
      (shoulds.length === 0 || shoulds.some((inner) => matches(id, source, inner)))
    );
  }
  throw new Error(`Unsupported clause in the in-memory storage: ${JSON.stringify(clause)}`);
};

/** The only primary term the in-memory index has. */
const PRIMARY_TERM = 1;

/** Optimistic concurrency as Elasticsearch checks it: both fields, or neither. */
const assertVersion = <TStored>(
  existing: StoredEntry<TStored> | undefined,
  {
    if_seq_no: ifSeqNo,
    if_primary_term: ifPrimaryTerm,
  }: { if_seq_no?: number; if_primary_term?: number }
) => {
  if ((ifSeqNo === undefined) !== (ifPrimaryTerm === undefined)) {
    throw Object.assign(new Error('if_seq_no and if_primary_term must be set together'), {
      statusCode: 400,
    });
  }
  if (ifSeqNo !== undefined && (existing?.seqNo !== ifSeqNo || ifPrimaryTerm !== PRIMARY_TERM)) {
    throw conflict();
  }
};

/**
 * Just enough of the storage adapter for service tests: term / terms filters and bool
 * filter / should, versioned reads, `op_type: 'create'` and `if_seq_no` / `if_primary_term`
 * conflicts, bulk deletes, and Elasticsearch's versioned bulk delete.
 *
 * Models the refresh lag: a search, and a get with `realtime: false`, only see refreshed writes,
 * while a real-time get sees the latest one. Writes through the storage client wait for a refresh,
 * as the storage adapter's do by default; `put` refreshes unless told not to.
 */
export const createInMemoryStorage = <TStored extends StoredInvestigationAttachment>() => {
  const entries = new Map<string, StoredEntry<TStored>>();
  let refreshed = new Map<string, StoredEntry<TStored>>();
  let seqNo = 0;
  const refresh = () => {
    refreshed = new Map(entries);
  };

  const get = jest.fn(
    async ({
      id,
      realtime = true,
    }: {
      id: string;
      realtime?: boolean;
    }): Promise<GetResponse<TStored>> => {
      const entry = (realtime ? entries : refreshed).get(id);
      if (!entry) {
        throw notFound();
      }
      return {
        _index: '.kibana-test',
        _id: id,
        found: true,
        _source: entry.source,
        _seq_no: entry.seqNo,
        _primary_term: PRIMARY_TERM,
      };
    }
  );

  const storage: InvestigationAttachmentStorage<TStored> & {
    entries: Map<string, StoredEntry<TStored>>;
    /**
     * Writes as another writer would, bumping the version. With `refresh: false` the write is not
     * searchable until the next refresh, as another writer's write whose refresh is still pending.
     */
    put: (id: string, source: TStored, options?: { refresh?: boolean }) => void;
    /** Makes every write so far searchable, as an index refresh. */
    refresh: () => void;
    /** Elasticsearch's get by id; real time unless `realtime: false`. */
    get: typeof get;
    /** Elasticsearch's real-time get by id, for storage clients that expose it. */
    getRealtime: jest.Mock<Promise<GetResponse<TStored>>, [string]>;
    /** Elasticsearch's bulk delete at versions: per-item 409 / 404 results, one refresh. */
    bulkDeleteAtVersions: jest.Mock<
      Promise<BulkResponse>,
      [Array<{ id: string; seqNo: number; primaryTerm: number }>]
    >;
  } = {
    entries,
    put: (id, source, { refresh: refreshAfter = true } = {}) => {
      entries.set(id, { source, seqNo: ++seqNo });
      if (refreshAfter) {
        refresh();
      }
    },
    refresh,
    get,
    search: jest.fn(async (request) => {
      if (request._source === false) {
        // Like the storage adapter, which migrates every hit's source.
        throw new Error('Source must be an object, got undefined');
      }
      const filter = request.query?.bool?.filter;
      const clauses = Array.isArray(filter) ? filter : filter ? [filter] : [];
      const hits = [...refreshed.entries()]
        .filter(([id, { source }]) => clauses.every((clause) => matches(id, source, clause)))
        .slice(0, request.size)
        .map(([id, entry]) => ({
          _index: '.kibana-test',
          _id: id,
          _source: entry.source,
          ...(request.seq_no_primary_term && { _seq_no: entry.seqNo, _primary_term: PRIMARY_TERM }),
        }));
      return { hits: { hits } };
    }),
    getRealtime: jest.fn(async (id: string) => get({ id, realtime: true })),
    bulkDeleteAtVersions: jest.fn(async (claims) => {
      const items = claims.map(({ id, seqNo: ifSeqNo, primaryTerm }) => {
        const existing = entries.get(id);
        if (existing?.seqNo !== ifSeqNo || primaryTerm !== PRIMARY_TERM) {
          // Elasticsearch answers a versioned delete of a missing document with a conflict too.
          const error = { type: 'version_conflict_engine_exception', reason: 'version conflict' };
          return { delete: { _index: '.kibana-test', _id: id, status: 409, error } };
        }
        entries.delete(id);
        return { delete: { _index: '.kibana-test', _id: id, status: 200, result: 'deleted' } };
      });
      refresh();
      return { errors: items.some((item) => item.delete.status !== 200), items, took: 0 };
    }),
    index: jest.fn(async (request) => {
      const existing = entries.get(request.id ?? '');
      if (request.op_type === 'create' && existing) {
        throw conflict();
      }
      assertVersion(existing, request);
      const id = request.id ?? `generated-${seqNo + 1}`;
      entries.set(id, { source: request.document as TStored, seqNo: ++seqNo });
      refresh();
      return {
        _id: id,
        _index: '.kibana-test',
        _version: 1,
        _shards: { total: 1, successful: 1, failed: 0 },
        result: 'created' as const,
      };
    }),
    delete: jest.fn(async (request) => {
      assertVersion(entries.get(request.id), request);
      const deleted = entries.delete(request.id);
      refresh();
      return {
        acknowledged: true,
        result: deleted ? ('deleted' as const) : ('not_found' as const),
      };
    }),
    bulk: jest.fn(async (request) => {
      for (const operation of request.operations) {
        if ('delete' in operation) {
          entries.delete(operation.delete._id);
        }
      }
      refresh();
      return { errors: false, items: [], took: 0 };
    }),
  };
  return storage;
};
