/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BulkOperationBase,
  BulkOperationContainer,
  BulkResponse,
  WriteResponseBase,
} from '@elastic/elasticsearch/lib/api/types';
import type { SavedObjectsBulkGetObject } from '@kbn/core/server';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { pick } from 'lodash';
import { makeCase, makeObservablePreviewResponse } from '../__test_helpers__';
import { CASE_INDEX_NAME } from '../constants';
import type { CaseAnalyticsDoc } from './case_doc_builder';
import { CasesAnalyticsV2Writer } from '.';

const SPACE = 'investigations';
const ID = 'case-1';
const NEIGHBOR = 'case-2';
const PRIMARY_TERM = 7;
type Action = 'create' | 'index' | 'delete';
type Mirror = CaseAnalyticsDoc | { space_id: string; mirror_reserved_at: string; case?: never };
const blankReservation = () => ({ mirror_reserved_at: expect.any(String), space_id: SPACE });

// Model one primary shard. All APIs use the same history; deleting a document does not
// reset the sequence number. Unconditional writes really do succeed, as they would in ES.
const createMirrorStore = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const docs = new Map<string, { seqNo: number; source: Mirror }>();
  const versions = new Map<string, number>();
  const conflicts: Array<{ action: Action; id: string }> = [];
  let nextSeqNo = 0;
  const write = jest.fn((action: Action, meta: BulkOperationBase, document?: Mirror) => {
    const { _id: id, _index: index, if_seq_no: seqNo, if_primary_term: term } = meta;
    if (!id || index !== CASE_INDEX_NAME) throw new Error('Expected a named .cases document');
    const current = docs.get(id);
    if ((seqNo === undefined) !== (term === undefined)) {
      return {
        status: 400,
        error: { type: 'illegal_argument_exception', reason: 'Incomplete CAS' },
      };
    }
    if (
      (action === 'create' && current) ||
      (seqNo !== undefined && (seqNo !== current?.seqNo || term !== PRIMARY_TERM))
    ) {
      conflicts.push({ action, id });
      return {
        status: 409,
        error: { type: 'version_conflict_engine_exception', reason: 'Conflict' },
      };
    }

    const version = (versions.get(id) ?? 0) + 1;
    versions.set(id, version);
    const assigned = nextSeqNo++;
    const body: WriteResponseBase = {
      _id: id,
      _index: index,
      _primary_term: PRIMARY_TERM,
      _seq_no: assigned,
      _version: version,
      _shards: { total: 1, successful: 1, failed: 0 },
      result:
        action === 'delete' ? (current ? 'deleted' : 'not_found') : current ? 'updated' : 'created',
    };
    if (action === 'delete') {
      docs.delete(id);
      return { status: current ? 200 : 404, body };
    }
    if (!document) throw new Error('Expected a document after an index/create action');
    docs.set(id, { seqNo: assigned, source: structuredClone(document) });
    return { status: current ? 200 : 201, body };
  });

  const singleWrite = (...args: Parameters<typeof write>) => {
    const { body, status, error } = write(...args);
    if (!body || status >= 400) {
      throw Object.assign(new Error(error?.reason ?? 'Not found'), {
        meta: { statusCode: status },
      });
    }
    return body;
  };
  esClient.mget.mockResponseImplementation((request) => {
    if (request?.index !== CASE_INDEX_NAME || !Array.isArray(request.ids))
      throw new Error('Expected .cases ids');
    const fields = request._source;
    return {
      body: {
        docs: request.ids.map((_id) => {
          const current = docs.get(_id);
          return current
            ? {
                _index: CASE_INDEX_NAME,
                _id,
                found: true,
                _primary_term: PRIMARY_TERM,
                _seq_no: current.seqNo,
                _source: Array.isArray(fields)
                  ? pick(current.source, fields)
                  : fields === false
                    ? undefined
                    : current.source,
              }
            : { _index: CASE_INDEX_NAME, _id, found: false };
        }),
      },
    };
  });
  esClient.index.mockImplementation(
    async ({ op_type = 'index', index: _index, id: _id, if_primary_term, if_seq_no, document }) =>
      singleWrite(op_type, { _index, _id, if_primary_term, if_seq_no }, document as Mirror)
  );
  esClient.create.mockImplementation(async ({ index: _index, id: _id, document }) =>
    singleWrite('create', { _index, _id }, document as Mirror)
  );
  esClient.delete.mockImplementation(
    async ({ index: _index, id: _id, if_primary_term, if_seq_no }) =>
      singleWrite('delete', { _index, _id, if_primary_term, if_seq_no })
  );
  esClient.bulk.mockImplementation(async (request) => {
    const lines = request?.operations ?? [];
    const items: BulkResponse['items'] = [];
    let errors = false;
    for (let i = 0; i < lines.length;) {
      const header = lines[i++] as BulkOperationContainer;
      const action = header?.create ? 'create' : header?.index ? 'index' : 'delete';
      const meta = header?.[action];
      if (!meta) throw new Error('Unexpected bulk operation');
      const document = action === 'delete' ? undefined : (lines[i++] as Mirror);
      const { body, status, error } = write(action, meta, document);
      errors ||= error !== undefined;
      items.push({ [action]: { _index: meta._index, _id: meta._id, ...body, status, error } });
    }
    return { took: 1, errors, items };
  });

  const expectFencedWrites = () => {
    for (const [action, meta, document] of write.mock.calls) {
      if (action === 'create') {
        expect(document).toEqual(blankReservation());
      } else {
        expect(meta).toMatchObject({
          if_seq_no: expect.any(Number),
          if_primary_term: PRIMARY_TERM,
        });
      }
    }
  };
  return { esClient, stored: (id: string) => docs.get(id)?.source, conflicts, expectFencedWrites };
};

const pauseResponse = () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    entered: entered.promise,
    resume: release.resolve,
    hold: async <T>(snapshot: T) => {
      entered.resolve();
      await release.promise;
      return snapshot;
    },
  };
};

const setup = () => {
  const mirror = createMirrorStore();
  const parents = new Map<string, ReturnType<typeof makeCase>>();
  const putParent = (id: string, title: string) => {
    const parent = makeCase(id);
    parent.namespaces = [SPACE];
    parent.attributes.title = title;
    parents.set(id, parent);
    return parent;
  };
  const savedObjectsClient = savedObjectsClientMock.create();
  const readParents = (requests: SavedObjectsBulkGetObject[]) => ({
    saved_objects: requests.map(({ id, type, fields, namespaces }) => {
      const parent = parents.get(id);
      return parent && parent.type === type && namespaces?.includes(SPACE)
        ? { ...parent, attributes: fields ? pick(parent.attributes, fields) : parent.attributes }
        : { id, type, error: { statusCode: 404, error: 'Not Found', message: 'Case not found' } };
    }),
  });
  savedObjectsClient.bulkGet.mockImplementation(async (requests) => readParents(requests));
  savedObjectsClient.search.mockResolvedValue(makeObservablePreviewResponse());
  const pauseParentRead = () => {
    const pause = pauseResponse();
    savedObjectsClient.bulkGet.mockImplementationOnce((requests) =>
      pause.hold(readParents(requests))
    );
    return pause;
  };
  const pausePreview = (values: Record<string, string[]>) => {
    const pause = pauseResponse();
    savedObjectsClient.search.mockImplementationOnce(() =>
      pause.hold(makeObservablePreviewResponse([values]))
    );
    return pause;
  };
  const node = () =>
    new CasesAnalyticsV2Writer({
      esClient: mirror.esClient,
      savedObjectsClient,
      logger: loggerMock.create(),
      maxRetries: 1,
      retryInitialDelayMs: 0,
    });
  const source = {
    put: putParent,
    delete: (id: string) => parents.delete(id),
    pauseParentRead,
    pausePreview,
    setPreview: (values: Record<string, string[]>) =>
      savedObjectsClient.search.mockResolvedValue(makeObservablePreviewResponse([values])),
  };
  return { mirror, source, first: node(), second: node() };
};

describe('Cases analytics write ordering across Kibana nodes', () => {
  // A hook returns void. Draining the virtual clock also joins its conflict retry, without
  // guessing how many promise turns or milliseconds the writer needs.
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-05-01T00:00:00Z') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe.each(['upsertCase', 'bulkUpsertCases', 'bulkUpsertCasesAwait'] as const)(
    '%s',
    (method) => {
      it.each(['existing', 'missing'] as const)(
        'does not resurrect a deleted case after a delayed preview (%s destination)',
        async (initial) => {
          const { first, second, mirror, source } = setup();
          if (initial === 'existing') {
            await second.bulkUpsertCasesAwait([source.put(ID, 'Already mirrored')]);
          }
          const stale = source.put(ID, 'Pending edit');
          const neighbor = source.put(NEIGHBOR, 'Unaffected');
          const pause = source.pausePreview({ [ID]: ['stale.example'] });
          const pending =
            method === 'upsertCase' ? first[method](stale) : first[method]([stale, neighbor]);
          await pause.entered;
          if (initial === 'missing') {
            expect(mirror.stored(ID)).toEqual(blankReservation());
          } else {
            expect(mirror.stored(ID)?.case?.title).toBe('Already mirrored');
          }

          source.delete(ID);
          if (method === 'upsertCase') second.deleteCase(ID);
          else second.bulkDeleteCases([ID]);
          await jest.runAllTimersAsync();
          expect(mirror.stored(ID)).toBeUndefined();

          pause.resume();
          await Promise.all([pending, jest.runAllTimersAsync()]);
          expect(mirror.conflicts).toContainEqual({ action: 'index', id: ID });
          expect(mirror.stored(ID)).toBeUndefined();
          if (method !== 'upsertCase')
            expect(mirror.stored(NEIGHBOR)?.case?.title).toBe('Unaffected');
          mirror.expectFencedWrites();
        }
      );
    }
  );

  it.each([
    ['parent', 'existing'],
    ['parent', 'missing'],
    ['preview', 'existing'],
  ] as const)(
    'does not overwrite a newer edit when an old %s read completes (%s destination)',
    async (stage, initial) => {
      const { first, second, mirror, source } = setup();
      const stale = source.put(ID, 'Old title');
      if (initial === 'existing') await second.bulkUpsertCasesAwait([stale]);
      const pause =
        stage === 'parent'
          ? source.pauseParentRead()
          : source.pausePreview({ [ID]: ['old.example'] });
      const pending =
        stage === 'parent' ? first.upsertCase(stale) : first.bulkUpsertCasesAwait([stale]);
      await pause.entered;
      if (initial === 'missing') expect(mirror.stored(ID)).toEqual(blankReservation());

      const edited = source.put(ID, 'New title');
      source.setPreview({ [ID]: ['new.example'] });
      second.upsertCase(edited);
      await jest.runAllTimersAsync();
      const latest = mirror.stored(ID);
      expect(latest?.case).toMatchObject({
        title: 'New title',
        observables: { domain: ['new.example'] },
      });

      pause.resume();
      await Promise.all([pending, jest.runAllTimersAsync()]);
      expect(mirror.conflicts).toContainEqual({ action: 'index', id: ID });
      expect(mirror.stored(ID)).toEqual(latest);
      mirror.expectFencedWrites();
    }
  );

  it.each(['deleteCase', 'bulkDeleteCases'] as const)(
    '%s cannot delete a recreated case after reading a missing parent',
    async (method) => {
      const { first, second, mirror, source } = setup();
      await second.bulkUpsertCasesAwait([source.put(ID, 'Original')]);
      source.delete(ID);
      const pause = source.pauseParentRead();
      if (method === 'deleteCase') first[method](ID);
      else first[method]([ID]);
      await pause.entered;

      await second.bulkUpsertCasesAwait([source.put(ID, 'Recreated')]);
      const recreated = mirror.stored(ID);
      expect(recreated?.case).toMatchObject({ id: ID, title: 'Recreated' });
      pause.resume();
      await jest.runAllTimersAsync();

      expect(mirror.conflicts).toContainEqual({ action: 'delete', id: ID });
      expect(mirror.stored(ID)).toEqual(recreated);
      mirror.expectFencedWrites();
    }
  );
});
