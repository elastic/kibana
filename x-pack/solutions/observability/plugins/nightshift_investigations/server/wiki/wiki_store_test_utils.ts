/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { createWikiPageStore } from './page_store';

const statusError = (statusCode: number) =>
  Object.assign(new Error(String(statusCode)), { statusCode });

/**
 * The real wiki page store over an Elasticsearch client that keeps documents in memory: get,
 * index (with the version check), create (409 when it exists) and a search that returns them all.
 */
export const setupWikiStore = (spaceId = 'default') => {
  const docs = new Map<string, { source: Record<string, unknown>; seqNo: number }>();
  let seq = 0;
  const written = (id: string, source: Record<string, unknown>) => {
    seq += 1;
    docs.set(id, { source: structuredClone(source), seqNo: seq });
    return { _id: id, _seq_no: seq, _primary_term: 1 };
  };
  const esClient = {
    get: async ({ id }: { id: string }) => {
      const doc = docs.get(id);
      if (!doc) {
        throw statusError(404);
      }
      return {
        _id: id,
        found: true,
        _source: structuredClone(doc.source),
        _seq_no: doc.seqNo,
        _primary_term: 1,
      };
    },
    index: async ({
      id,
      document,
      if_seq_no: ifSeqNo,
    }: {
      id: string;
      document: Record<string, unknown>;
      if_seq_no?: number;
    }) => {
      if (ifSeqNo !== undefined && docs.get(id)?.seqNo !== ifSeqNo) {
        throw statusError(409);
      }
      return written(id, document);
    },
    create: async ({ id, document }: { id: string; document: Record<string, unknown> }) => {
      if (docs.has(id)) {
        throw statusError(409);
      }
      return written(id, document);
    },
    search: async () => ({
      hits: {
        hits: [...docs.entries()].map(([id, { source }]) => ({
          _id: id,
          _source: structuredClone(source),
        })),
      },
    }),
    delete: async ({ id }: { id: string }) => {
      docs.delete(id);
      return {};
    },
  };
  const store = createWikiPageStore({
    esClient: esClient as never,
    logger: loggerMock.create(),
    spaceId,
  });
  return {
    store,
    /** Seeds a stored document as it is in the index (page id, without the space prefix). */
    seed: (pageId: string, source: Record<string, unknown>) => {
      written(`${spaceId}:${pageId}`, source);
    },
    raw: (pageId: string) => docs.get(`${spaceId}:${pageId}`)?.source,
  };
};
