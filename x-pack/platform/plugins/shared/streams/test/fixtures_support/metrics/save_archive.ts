/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { gzipSync } from 'zlib';

const RECORD_SEPARATOR = '\n\n';
/** One page holds a whole capture. A bigger capture needs paging first. */
const MAX_DOCUMENTS = 10000;

/** The part of the Elasticsearch client that the capture needs, so a test can pass a plain mock. */
interface EsClient {
  search(request: {
    index: string;
    query: object;
    size: number;
    sort: Array<Record<string, 'asc' | 'desc'>>;
    track_total_hits: boolean;
  }): Promise<{
    hits: {
      total?: number | { value: number };
      hits: Array<{ _index: string; _id?: string; _source?: unknown }>;
    };
  }>;
  indices: { getMapping(request: { index: string }): Promise<unknown> };
}

/**
 * Writes the documents of a query as an `es_archiver` data file, plus the mappings next to it.
 * `es_archiver save` cannot read a data stream whose template lists a component template that
 * does not exist, such as `metrics@custom` on serverless, so the capture reads the documents itself.
 */
export const saveArchive = async ({
  esClient,
  index,
  query,
  directory,
}: {
  esClient: EsClient;
  index: string;
  query: object;
  directory: string;
}): Promise<{ count: number }> => {
  const { hits } = await esClient.search({
    index,
    query,
    size: MAX_DOCUMENTS,
    sort: [{ '@timestamp': 'asc' }],
    track_total_hits: true,
  });

  const total = typeof hits.total === 'number' ? hits.total : (hits.total?.value ?? 0);
  if (total > MAX_DOCUMENTS) {
    throw new Error(
      `The query matches ${total} documents. A capture holds at most ${MAX_DOCUMENTS}.`
    );
  }

  const records = hits.hits.map((hit) => ({
    type: 'doc',
    value: { index: hit._index, id: hit._id, source: hit._source },
  }));

  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'data.json.gz'),
    gzipSync(
      records.map((record) => JSON.stringify(record, null, 2)).join(RECORD_SEPARATOR) +
        RECORD_SEPARATOR
    )
  );
  writeFileSync(
    join(directory, 'mappings.json'),
    `${JSON.stringify(await esClient.indices.getMapping({ index }), null, 2)}\n`
  );

  return { count: records.length };
};
