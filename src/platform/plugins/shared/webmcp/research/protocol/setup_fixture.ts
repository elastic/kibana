/*
 * Fixture setup for the WebMCP pilot (protocol v1).
 *
 * Creates the synthetic index `webmcp_fixture` with a deterministic document
 * set, then runs every catalog query through Elasticsearch's ES|QL `_query`
 * API and prints the row counts. Those counts are the independent oracle the
 * evaluation compares Discover's results against; they are frozen in
 * catalog.json and must be regenerated (and the protocol version bumped) if
 * the fixture changes.
 *
 * Deterministic: a seeded PRNG, a fixed time range, no dependence on "now".
 * Idempotent: deletes and recreates the index.
 *
 * Env:
 *   ES_URL        default http://localhost:9200
 *   ES_USER/ES_PASSWORD  default elastic / changeme (local dev defaults)
 *   WEBMCP_FIXTURE_CHECK=1  only run the oracle queries; do not touch the index
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ES_URL = process.env.ES_URL ?? 'http://localhost:9200';
const auth = Buffer.from(
  `${process.env.ES_USER ?? 'elastic'}:${process.env.ES_PASSWORD ?? 'changeme'}`
).toString('base64');
const INDEX = 'webmcp_fixture';
const DOCS = 200;
const RANGE_START = Date.UTC(2026, 0, 1, 0, 0, 0); // 2026-01-01T00:00:00Z
const RANGE_END = Date.UTC(2026, 0, 2, 0, 0, 0); // 2026-01-02T00:00:00Z
const HOSTS = ['web-01', 'web-02', 'web-03', 'api-01', 'api-02'];
const STATUSES = [200, 200, 200, 200, 200, 200, 301, 404, 404, 500, 503];
const PATHS = ['/', '/login', '/api/search', '/api/items', '/docs', '/health'];

// mulberry32: small, seeded, good enough for a fixture.
const prng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const es = async (
  method: string,
  path: string,
  body?: unknown,
  contentType = 'application/json'
) => {
  const response = await fetch(`${ES_URL}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': contentType },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!response.ok && !(method === 'DELETE' && response.status === 404)) {
    throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  }
  return json as any;
};

const buildDocs = () => {
  const random = prng(20260101);
  const docs = [];
  for (let i = 0; i < DOCS; i++) {
    // Spread evenly across the day with a little seeded jitter, so time-bounded
    // queries have exact, reproducible counts.
    const base = RANGE_START + ((RANGE_END - RANGE_START) * i) / DOCS;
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

const catalog = JSON.parse(readFileSync(resolve(import.meta.dirname, 'catalog.json'), 'utf8')) as {
  version: string;
  timeRange: { from: string; to: string };
  queries: Array<{ id: string; esql: string; description: string; expectedRows?: number }>;
};

if (process.env.WEBMCP_FIXTURE_CHECK !== '1') {
  await es('DELETE', `/${INDEX}`);
  await es('PUT', `/${INDEX}`, {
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
  const docs = buildDocs();
  const bulk =
    docs
      .map(
        (doc) =>
          `${JSON.stringify({ index: { _index: INDEX, _id: String(doc.seq) } })}\n${JSON.stringify(doc)}`
      )
      .join('\n') + '\n';
  const result = await es('POST', '/_bulk?refresh=wait_for', bulk, 'application/x-ndjson');
  if (result.errors) throw new Error('bulk indexing reported errors');
  process.stdout.write(`indexed ${docs.length} docs into ${INDEX}\n`);
}

// Oracle: run every catalog query with the fixed time range the way Discover will.
const oracle: Record<string, number> = {};
for (const query of catalog.queries) {
  const result = await es('POST', '/_query?format=json', {
    query: query.esql,
    filter: { range: { '@timestamp': { gte: catalog.timeRange.from, lte: catalog.timeRange.to } } },
  });
  oracle[query.id] = (result.values as unknown[]).length;
}
process.stdout.write(JSON.stringify({ index: INDEX, docs: DOCS, oracle }, null, 2) + '\n');
const mismatches = catalog.queries.filter(
  (q) => q.expectedRows !== undefined && q.expectedRows !== oracle[q.id]
);
if (mismatches.length) {
  process.stderr.write(`expectedRows mismatch for: ${mismatches.map((q) => q.id).join(', ')}\n`);
  process.exitCode = 2;
}
