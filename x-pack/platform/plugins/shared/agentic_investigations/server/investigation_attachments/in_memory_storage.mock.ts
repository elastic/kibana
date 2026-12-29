/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { StoredInvestigationAttachment } from '../../common/investigation_attachments';
import type { InvestigationAttachmentStorage } from './attachment_doc_service';

interface StoredEntry<TStored> {
  source: TStored;
  seqNo: number;
}

const conflict = () => Object.assign(new Error('version_conflict'), { statusCode: 409 });
/** What the storage adapter's `get` throws for a missing document or index. */
const notFound = () =>
  Object.assign(new Error('resource_not_found_exception'), { statusCode: 404 });

/** The only primary term the in-memory index has. */
const PRIMARY_TERM = 1;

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

/**
 * Just enough of the storage adapter for service tests: term / terms filters and bool
 * filter / should, versioned reads, `op_type: 'create'` and `if_seq_no` conflicts, bulk deletes.
 *
 * Models the refresh lag: a search only sees refreshed writes, while `get` (real time, like the
 * storage adapter's) sees the latest one. Writes through the storage client wait for a refresh,
 * as the storage adapter's do by default; `put` refreshes unless told not to.
 */
export const createInMemoryStorage = <TStored extends StoredInvestigationAttachment>() => {
  const entries = new Map<string, StoredEntry<TStored>>();
  let refreshed = new Map<string, StoredEntry<TStored>>();
  let seqNo = 0;
  const refresh = () => {
    refreshed = new Map(entries);
  };

  const storage: InvestigationAttachmentStorage<TStored> & {
    entries: Map<string, StoredEntry<TStored>>;
    /**
     * Writes as another writer would, bumping the version. With `refresh: false` the write is not
     * searchable until the next refresh, as another writer's write whose refresh is still pending.
     */
    put: (id: string, source: TStored, options?: { refresh?: boolean }) => void;
    /** Makes every write so far searchable, as an index refresh. */
    refresh: () => void;
  } = {
    entries,
    put: (id, source, { refresh: refreshAfter = true } = {}) => {
      entries.set(id, { source, seqNo: ++seqNo });
      if (refreshAfter) {
        refresh();
      }
    },
    refresh,
    get: jest.fn(async ({ id }) => {
      const entry = entries.get(id);
      if (!entry) {
        throw notFound();
      }
      return {
        _index: '.kibana-test',
        _id: id,
        found: true as const,
        _source: entry.source,
        _seq_no: entry.seqNo,
        _primary_term: PRIMARY_TERM,
      };
    }),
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
    index: jest.fn(async (request) => {
      const existing = entries.get(request.id ?? '');
      if (request.op_type === 'create' && existing) {
        throw conflict();
      }
      if (request.if_seq_no !== undefined && existing?.seqNo !== request.if_seq_no) {
        throw conflict();
      }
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
      const existing = entries.get(request.id);
      if (request.if_seq_no !== undefined && existing?.seqNo !== request.if_seq_no) {
        throw conflict();
      }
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
