/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { esqlCompileEvaluator } from '.';
import { setParseTimeoutMs, stopParseWorker } from './parse_worker';
import type { EvidenceRound } from '../evidence/types';
import type { EvaluatorContext } from '../types';

const traceId = 'trace-1';
// Fails the test if a cluster check reaches for the trace reader instead of the caller client.
const traceReaderMock = new Proxy(
  {},
  {
    get: () => {
      throw new Error('trace reader must not be used for cluster checks');
    },
  }
) as unknown as ElasticsearchClient;
const log = { warn: jest.fn(), debug: jest.fn() } as unknown as EvaluatorContext['log'];

const round = (message: string): EvidenceRound => ({
  input: { message: 'query' },
  steps: [],
  response: { message },
});

const createEsClient = (rejects?: Error) => {
  const requestMock = jest.fn();
  if (rejects) {
    requestMock.mockRejectedValue(
      Object.assign(rejects, {
        meta: { statusCode: 400, body: { error: { reason: rejects.message } } },
      })
    );
  } else {
    requestMock.mockResolvedValue({});
  }
  return {
    esClient: {
      esql: {
        query: (params: { query: string }) => requestMock({ body: { query: params.query } }),
      },
    } as unknown as ElasticsearchClient,
    requestMock,
  };
};

describe('esql-compile', () => {
  // Generous so tests that expect a query to be sent do not depend on wall-clock time.
  beforeAll(() => setParseTimeoutMs(10000));
  afterAll(() => {
    setParseTimeoutMs();
    stopParseWorker();
  });

  it('is not applicable, and makes no call, when the trace has no caller client', async () => {
    const { esClient, requestMock } = createEsClient();
    const result = await esqlCompileEvaluator.evaluate({
      round: round('```esql\nFROM logs-* | LIMIT 1\n```'),
      trace: { traceId, esClient },
      log,
    });
    expect(result.notApplicable).toBeDefined();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('passes when no ES|QL is present', async () => {
    const { esClient } = createEsClient();
    await expect(
      esqlCompileEvaluator.evaluate({
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        round: round('No queries here'),
        log,
      })
    ).resolves.toEqual({
      scores: [
        {
          name: 'esql-compile',
          score: 1,
          label: 'pass',
          explanation: 'No ES|QL queries to compile',
        },
      ],
    });
  });

  it('is not applicable when queries are present but no trace gives access to Elasticsearch', async () => {
    await expect(
      esqlCompileEvaluator.evaluate({
        round: round('```esql\nFROM logs-*\n| LIMIT 5\n```'),
        log,
      })
    ).resolves.toEqual({
      scores: [],
      notApplicable: { reason: 'No requester-scoped Elasticsearch client available' },
    });
  });

  it('compiles a fenced query with a pipe once, without a fence-polluted inline copy', async () => {
    const { esClient, requestMock } = createEsClient();
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Run this:\n```esql\nFROM logs-*\n| LIMIT 5\n```\nDone.'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { query: 'FROM logs-*\n| LIMIT 5\n| LIMIT 0' } })
    );
    expect(result.scores[0].score).toBe(1);
  });

  it('still compiles an inline query that sits next to a fenced one', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n| LIMIT 5\n```\nAlso FROM metrics-* | STATS count()'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('appends LIMIT 0 even after an existing LIMIT', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n| LIMIT 10\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { query: 'FROM logs-*\n| LIMIT 10\n| LIMIT 0' },
      })
    );
  });

  it('keeps LIMIT 0 out of a trailing line comment', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-* | WHERE x > 1 // check\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { query: 'FROM logs-* | WHERE x > 1 // check\n| LIMIT 0' },
      })
    );
  });

  it('appends LIMIT 0 when the query has no LIMIT', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n| WHERE x > 1\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { query: 'FROM logs-*\n| WHERE x > 1\n| LIMIT 0' },
      })
    );
  });

  it('fails when ES rejects the query', async () => {
    const { esClient } = createEsClient(new Error('Unknown column [foo]'));
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n| EVAL bad = foo\n```'),
      log,
    });
    expect(result.scores[0].score).toBe(0);
    expect(result.scores[0].label).toBe('fail');
    expect(result.scores[0].explanation).toContain('Unknown column');
  });

  it('scores partial failures proportionally', async () => {
    const { esClient, requestMock } = createEsClient();
    requestMock.mockImplementation(({ body }: { body: { query: string } }) =>
      body.query.includes('bad-index')
        ? Promise.reject(Object.assign(new Error('index not found'), { meta: { statusCode: 400 } }))
        : Promise.resolve({})
    );
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n```\n```esql\nFROM bad-index-xyz\n```'),
      log,
    });
    expect(result.scores[0].score).toBe(0.5);
    expect(result.scores[0].label).toBe('fail');
  });

  it('ignores ES|QL that appears only in a tool result', async () => {
    const { esClient, requestMock } = createEsClient();
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'x', arguments: {}, result: '```esql\nFROM logs-*\n| LIMIT 1\n```' }],
        response: { message: 'done' },
      },
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('does not read prose "from" followed by a markdown table as a query', async () => {
    const { esClient, requestMock } = createEsClient();
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Data from last week\n\n| host | count |\n| a | 1 |'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
    expect(result.scores[0]).toMatchObject({ score: 1 });
  });

  it('stops an inline query at the next line that does not continue with a pipe', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('FROM logs-* | WHERE x > 1\n  | LIMIT 5\nThis returns rows.'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: { query: 'FROM logs-* | WHERE x > 1\n  | LIMIT 5\n| LIMIT 0' },
      })
    );
  });

  it('compiles an inline tool-argument query without the following argument values', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'x', arguments: { query: 'FROM logs-* | LIMIT 1', note: 'tagged' } }],
        response: { message: 'done' },
      },
      log,
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ body: { query: 'FROM logs-* | LIMIT 1\n| LIMIT 0' } })
    );
  });

  it('does not penalise non-400/404 Elasticsearch errors', async () => {
    const { esClient, requestMock } = createEsClient();
    requestMock.mockRejectedValue(
      Object.assign(new Error('forbidden'), { meta: { statusCode: 403 } })
    );
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-*\n```'),
      log,
    });
    expect(result.scores).toEqual([]);
    expect(result.notApplicable?.reason).toContain('skipped');
  });

  it('skips queries beyond the cap', async () => {
    const { esClient, requestMock } = createEsClient();
    const blocks = Array.from({ length: 25 }, (_, i) => `\`\`\`esql\nFROM logs-${i}\n\`\`\``);
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(blocks.join('\n')),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(20);
    expect(result.scores[0].explanation).toContain('5 skipped');
  });

  it('does not include the closing backtick or trailing prose of an inline query', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('Run `FROM logs-* | STATS count()` to see totals'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0][0].body.query).toBe('FROM logs-* | STATS count()\n| LIMIT 0');
  });

  it.each([
    'FROM .security-7 | LIMIT 5',
    'FROM logs-*, .kibana | LIMIT 5',
    'FROM remote:.alerts-default | LIMIT 5',
    'FROM <logs-{now/d}> | LIMIT 5',
  ])('skips %j without sending it to Elasticsearch', async (query) => {
    const { esClient, requestMock } = createEsClient();
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
    expect(result.scores).toEqual([]);
  });

  it('still sends a query with wildcard and remote-prefixed sources', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM remote:logs-*, metrics-* | LIMIT 5\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['bare line', 'FROM logs-* | KEEP `host.name`, `@timestamp`'],
    ['multi-line', 'FROM logs-*\n| STATS `count` = COUNT(*)\n| KEEP `count`'],
  ])('keeps backticked field names in a %s query', async (_label, query) => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round(`Try this:\n${query}\n\nDone.`),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0][0].body.query).toBe(`${query}\n| LIMIT 0`);
  });

  it('keeps backticked field names in an untagged fence', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```\nFROM logs-*\n| KEEP `host.name`\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0][0].body.query).toBe(
      'FROM logs-*\n| KEEP `host.name`\n| LIMIT 0'
    );
  });

  it.each([
    'FROM logs-* | WHERE url == "http://x" | LOOKUP JOIN .secret ON x',
    'FROM logs-* | WHERE a == "/*" | LOOKUP JOIN .secret ON x | WHERE b == "*/"',
    'FROM logs-* | LOOKUP JOIN .secret ON x',
  ])('skips %j (hidden join source)', async (query) => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it.each([
    'FROM logs-* | EVAL ts = DATE_TRUNC(1 day, @timestamp)',
    'FROM logs-* | WHERE message LIKE "*from .env*"',
    'FROM logs-* METADATA _id | LIMIT 1',
    'FROM logs-*\n| LIMIT 1',
    'FROM logs-* | WHERE x == "a.b"',
    'FROM logs-* | LOOKUP JOIN lookup-idx ON x',
  ])('still sends %j', async (query) => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    'FROM logs-*, (FROM .kibana | LIMIT 1)',
    'FROM logs-* | WHERE x IN (FROM .kibana)',
    'FROM logs-* | FORK (WHERE a == 1) (LOOKUP JOIN .secret ON x)',
    'FROM logs-* /* " */ | LOOKUP JOIN .secret ON x | EVAL c = "y" /* " */',
    'FROM logs-* | WHERE | LOOKUP JOIN .secret ON',
  ])('skips %j (hidden source the parser or fallback finds)', async (query) => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('sends a quoted source name and a query the parser rejects when no dot-name appears', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM "logs-*" | LIMIT 1\n```\n```esql\nFROM logs-* | WHERE\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(2);
  });

  it('skips queries over the length cap', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-* | WHERE x == "' + 'a'.repeat(10_000) + '"\n```'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('handles a pathological quote/backslash input quickly', async () => {
    const { esClient } = createEsClient();
    const start = Date.now();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-* | WHERE x == ' + '"\\'.repeat(100000) + '\n```'),
      log,
    });
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it.each(['FROM "logs-*,.kibana"', 'FROM `.kibana`', 'FROM "logs-*", ".kibana"'])(
    'skips the quoted hidden source in %j',
    async (from) => {
      const { esClient, requestMock } = createEsClient();
      await esqlCompileEvaluator.evaluate({
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        round: round('```esql\n' + from + ' | LIMIT 1\n```'),
        log,
      });
      expect(requestMock).not.toHaveBeenCalled();
    }
  );

  it('sends a quoted comma list of visible sources', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM "logs-*,metrics-*" | LIMIT 1\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['9.8k chained additions', 'FROM logs-* | EVAL x = ' + '1+'.repeat(4900) + '1'],
    ['1k unary minus run', 'FROM logs-* | EVAL x = ' + '-'.repeat(1000) + '1'],
    ['3k unary minus run', 'FROM logs-* | EVAL x = ' + '-'.repeat(3000) + '1'],
    ['deep parens', 'FROM logs-* | WHERE ' + '('.repeat(500) + 'x' + ')'.repeat(500)],
    ['many NOTs', 'FROM logs-* | WHERE ' + 'NOT '.repeat(100) + 'x'],
    ['600+ operators under the cap', 'FROM logs-* | EVAL x = ' + '1+'.repeat(700) + '1'],
  ])('skips %s quickly without throwing', async (_label, query) => {
    const { esClient, requestMock } = createEsClient();
    const start = Date.now();
    const result = await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(Date.now() - start).toBeLessThan(200);
    expect(requestMock).not.toHaveBeenCalled();
    expect(result.scores).toEqual([]);
  });

  it('still sends a realistic ~1.5k-char query with a long WHERE', async () => {
    const clauses = Array.from({ length: 40 }, (_, i) => `host.name == "web${i}.example.com"`);
    const query = `FROM logs-endpoint.events.process-*\n| WHERE ${clauses.join(
      ' OR '
    )}\n| LIMIT 10`;
    expect(query.length).toBeGreaterThan(1300);
    expect(query.length).toBeLessThan(2000);
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\n' + query + '\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('sends a broken query whose partial tree shows only visible sources', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM logs-* | WHERE file.extension == ".exe" |\n```'),
      log,
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it('skips a broken query that reads a hidden source', async () => {
    const { esClient, requestMock } = createEsClient();
    await esqlCompileEvaluator.evaluate({
      trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
      round: round('```esql\nFROM .kibana | WHERE\n```'),
      log,
    });
    expect(requestMock).not.toHaveBeenCalled();
  });

  describe('parse speed', () => {
    const run = async (queries: string[]) => {
      const { esClient, requestMock } = createEsClient();
      const start = Date.now();
      const result = await esqlCompileEvaluator.evaluate({
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        round: round(queries.map((q) => '```esql\n' + q + '\n```').join('\n')),
        log,
      });
      return { result, requestMock, ms: Date.now() - start };
    };

    it.each([
      ['NOT f( x49', 'FROM logs-* | WHERE ' + 'NOT f('.repeat(49) + 'x' + ')'.repeat(49)],
      ['f(x,  x49', 'FROM logs-* | EVAL y = ' + 'f(x, '.repeat(49) + 'x' + ')'.repeat(49)],
    ])('skips %s in under 50 ms', async (_label, query) => {
      const { ms, requestMock } = await run([query]);
      expect(ms).toBeLessThan(50);
      expect(requestMock).not.toHaveBeenCalled();
    });

    it('still sends a realistic depth-3 query', async () => {
      const query =
        'FROM logs-*\n| WHERE (a == 1 AND (b == 2 OR (c == 3)))\n| EVAL x = ROUND(TO_DOUBLE(bytes) / CASE(a > 1, 2, 3))';
      const { requestMock } = await run([query]);
      expect(requestMock).toHaveBeenCalledTimes(1);
    });

    it('sends a depth-4 string-cleanup chain', async () => {
      const { requestMock } = await run([
        'FROM logs-* | EVAL x = TO_LOWER(SUBSTRING(TRIM(CONCAT(host.name, "a")), 1, 5))',
      ]);
      expect(requestMock).toHaveBeenCalledTimes(1);
    });

    it('skips a reviewer-style slow query at a 50 ms cut-off', async () => {
      // Dense NOT NOT / - - / CASE / COALESCE / :: input, depth <= 6; ~540 ms cold in-process.
      const query =
        'FROM logs-* | EVAL y = NOT NOT NOT NOT - - COALESCE(- - b + COALESCE(- - CASE(bytes, bytes, b), NOT NOT NOT NOT COALESCE(b, "x", "x")), NOT NOT - - COALESCE(NOT NOT - - CASE(b, b, b), CASE(1, 1, bytes), NOT NOT COALESCE("x", 1, b)) + bytes, NOT NOT 1)::double::keyword + - - COALESCE(NOT NOT b, "x", COALESCE(COALESCE(1, a, a) + CASE(1, bytes), - - COALESCE(bytes, "x", bytes) + "x" + CASE(b, "x") + CASE(a, a, b))) OR - - NOT NOT b OR - - NOT NOT CASE(1, a, - - CASE(COALESCE(a, "x", b), 1))';
      await run(['FROM logs-* | LIMIT 1']);
      setParseTimeoutMs(50);
      try {
        const { ms, requestMock, result } = await run([query]);
        expect(ms).toBeLessThan(1000);
        expect(requestMock).not.toHaveBeenCalled();
        expect(result.scores).toEqual([]);
      } finally {
        setParseTimeoutMs(10000);
      }
    });

    it('skips 20 varied depth-10 queries quickly', async () => {
      const queries = Array.from(
        { length: 20 },
        (_, i) => `FROM logs-* | WHERE ${'f('.repeat(10)}x${i}${')'.repeat(10)}`
      );
      const { ms, requestMock } = await run(queries);
      expect(ms).toBeLessThan(1000);
      expect(requestMock).not.toHaveBeenCalled();
    });

    it('skips unparsed the queries that come after the parse budget is spent', async () => {
      let now = 0;
      const spy = jest.spyOn(Date, 'now').mockImplementation(() => (now += 1100));
      try {
        const queries = Array.from({ length: 5 }, (_, i) => `FROM logs-${i}-* | LIMIT 1`);
        const { result, requestMock } = await run(queries);
        // Each check "takes" 1100 ms: the first two fit the budget check, the rest are skipped.
        expect(requestMock).toHaveBeenCalledTimes(2);
        expect(result.scores[0].metadata).toMatchObject({ queryCount: 2, skippedCount: 3 });
        expect(requestMock.mock.calls.map((c) => c[0].body.query)).toEqual([
          'FROM logs-0-* | LIMIT 1\n| LIMIT 0',
          'FROM logs-1-* | LIMIT 1\n| LIMIT 0',
        ]);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('inline extraction on adversarial text', () => {
    it.each([
      ['whitespace after FROM', 'FROM ' + ' '.repeat(100000)],
      ['repeated FROM', 'FROM a '.repeat(14000)],
      ['a long FROM x | pipeline', 'FROM x |' + '\n| WHERE a'.repeat(11000)],
    ])('finishes %s in linear time', async (_name, text) => {
      const { esClient } = createEsClient();
      const start = Date.now();
      await esqlCompileEvaluator.evaluate({
        round: round(text),
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        log,
      });
      expect(Date.now() - start).toBeLessThan(2000);
    });

    it('still extracts an inline query whose sources contain spaces and commas', async () => {
      const { esClient, requestMock } = createEsClient();
      await esqlCompileEvaluator.evaluate({
        round: round('Try FROM logs-*, metrics-*  | LIMIT 5\nthen done'),
        trace: { traceId, esClient: traceReaderMock, queryClient: esClient },
        log,
      });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          body: { query: 'FROM logs-*, metrics-*  | LIMIT 5\n| LIMIT 0' },
        })
      );
    });
  });
});
