/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Fixture reset between runs. The generator is the same as
 * `webmcp/research/protocol/setup_fixture.ts` (seed, spread, fields), so the
 * frozen oracle counts in catalog.json hold; `verifyOracle` checks that on
 * every reset rather than trusting it.
 */
import type { Client } from '@elastic/elasticsearch';
import type { Catalog } from './protocol';

const HOSTS = ['web-01', 'web-02', 'web-03', 'api-01', 'api-02'];
const STATUSES = [200, 200, 200, 200, 200, 200, 301, 404, 404, 500, 503];
const PATHS = ['/', '/login', '/api/search', '/api/items', '/docs', '/health'];

// mulberry32, bit for bit the generator in research/protocol/setup_fixture.ts: the frozen
// oracle counts depend on reproducing exactly the same documents.
/* eslint-disable no-bitwise */
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/* eslint-enable no-bitwise */

export const buildDocs = (catalog: Catalog) => {
  const random = prng(catalog.fixture.seed);
  const start = Date.parse(catalog.timeRange.from);
  const end = Date.parse(catalog.timeRange.to);
  const docs = [];
  for (let i = 0; i < catalog.fixture.docs; i++) {
    const base = start + ((end - start) * i) / catalog.fixture.docs;
    const jitter = Math.floor(random() * 60_000);
    docs.push({
      '@timestamp': new Date(base + jitter).toISOString(),
      host: HOSTS[Math.floor(random() * HOSTS.length)],
      status: STATUSES[Math.floor(random() * STATUSES.length)],
      path: PATHS[Math.floor(random() * PATHS.length)],
      bytes: 200 + Math.floor(random() * 9800),
      seq: i,
    });
  }
  return docs;
};

export async function resetFixture(es: Client, catalog: Catalog) {
  await es.indices.delete({ index: catalog.index }, { ignore: [404] });
  await es.indices.create({
    index: catalog.index,
    settings: { number_of_shards: 1, number_of_replicas: 0 },
    mappings: {
      properties: {
        '@timestamp': { type: 'date' },
        host: { type: 'keyword' },
        status: { type: 'integer' },
        path: { type: 'keyword' },
        bytes: { type: 'long' },
        seq: { type: 'integer' },
      },
    },
  });
  const docs = buildDocs(catalog);
  await es.bulk({
    refresh: 'wait_for',
    operations: docs.flatMap((doc) => [
      { index: { _index: catalog.index, _id: String(doc.seq) } },
      doc,
    ]),
  });
}

/** Row count of a catalog query through ES|QL with the fixed time range, independent of Discover. */
export async function oracleRows(es: Client, catalog: Catalog, esql: string): Promise<number> {
  const result = (await es.esql.query({
    query: esql,
    format: 'json',
    filter: { range: { '@timestamp': { gte: catalog.timeRange.from, lte: catalog.timeRange.to } } },
  })) as unknown as { values: unknown[] };
  return result.values.length;
}

export async function verifyOracle(es: Client, catalog: Catalog) {
  for (const query of catalog.queries) {
    const rows = await oracleRows(es, catalog, query.esql);
    if (rows !== query.expectedRows) {
      throw new Error(
        `fixture drift: ${query.id} returned ${rows}, catalog says ${query.expectedRows}`
      );
    }
  }
}
