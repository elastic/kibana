/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { skillPiiEvaluator } from '.';
import type { EvidenceRound } from '../evidence/types';
import type { EvaluatorContext } from '../types';

const traceId = 'trace-1';
const log = { warn: jest.fn(), debug: jest.fn() } as unknown as EvaluatorContext['log'];
const trace = { traceId, esClient: {} as NonNullable<EvaluatorContext['trace']>['esClient'] };

const round = (message: string): EvidenceRound => ({
  input: { message: 'query' },
  steps: [],
  response: { message },
});

describe('elastic-skill-pii', () => {
  it('passes clean output', async () => {
    await expect(
      skillPiiEvaluator.evaluate({ trace, round: round('All clear'), log })
    ).resolves.toEqual({
      scores: [
        {
          name: 'elastic-skill-pii',
          score: 1,
          label: 'pass',
          explanation: 'No hard-coded PII detected',
        },
      ],
    });
  });

  it('fails on an email address', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('Contact admin@contoso.internal.example for access'),
      log,
    });
    expect(result.scores[0].score).toBe(0);
    expect(result.scores[0].label).toBe('fail');
  });

  it.each(['react@18.2.0', 'lodash@4.17.21', 'name@1.0.0', 'icon@2x.png'])(
    'does not flag the package or asset reference %j',
    async (text) => {
      await expect(
        skillPiiEvaluator.evaluate({ trace, round: round(`Install ${text} now`), log })
      ).resolves.toMatchObject({ scores: [{ score: 1, label: 'pass' }] });
    }
  );

  it('allows addresses assembled from a template variable', async () => {
    await expect(
      skillPiiEvaluator.evaluate({
        trace,
        round: round('Notify jane.{id}.doe@corp.com later'),
        log,
      })
    ).resolves.toMatchObject({
      scores: [{ score: 1, label: 'pass' }],
    });
  });

  it('flags PII that appears in tool-call arguments', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'send', arguments: { to: 'admin@contoso.com' } }],
        response: { message: 'Done' },
      },
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
  });

  it.each(['jane@myexample.com', 'superuser@corp.com', 'contest@acme.com'])(
    'flags %s despite look-alike safe-list substrings',
    async (email) => {
      const result = await skillPiiEvaluator.evaluate({
        trace,
        round: round(`Send it to ${email} now`),
        log,
      });
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    }
  );

  it.each(['test@acme.com', 'user@acme.com', 'jane@example.com', 'bob@mail.example.org'])(
    'still allows documented safe address %s',
    async (email) => {
      const result = await skillPiiEvaluator.evaluate({
        trace,
        round: round(`Send it to ${email} now`),
        log,
      });
      expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
    }
  );

  it('ignores PII that only appears in tool results', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: {
        input: { message: 'query' },
        steps: [
          {
            tool_id: 'search',
            tool_call_id: 'c1',
            arguments: { query: 'users' },
            result: { email: 'admin@contoso.com' },
          },
        ],
        response: { message: 'Done' },
      },
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('still exempts a template token at the edge of the bounded context', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round(`${'x'.repeat(5000)}jane.{id}.doe@corp.com`),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('scans a long whitespace-free run of matches in bounded time', async () => {
    const content = Array.from({ length: 5000 }, (_, i) => `u${i}@corp.com`).join(',');
    const started = Date.now();
    const result = await skillPiiEvaluator.evaluate({ trace, round: round(content), log });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.scores[0].label).toBe('fail');
  });

  it.each([
    ['separate argument values', { to: 'admin@contoso.com', body: '{name}' }],
    ['a JSON-string argument', '{"to":"admin@contoso.com","body":"{name}"}'],
  ])('does not let a placeholder in %s exempt a real address', async (_label, args) => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: {
        input: { message: 'query' },
        steps: [{ tool_id: 'send', arguments: args }],
        response: { message: 'done' },
      },
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
  });

  it('flags an address wrapped in angle brackets', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('Contact <admin@contoso.com> for access'),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
  });

  it('does not flag an <email> placeholder', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('Send it to <email> or {email}'),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('scans a long local-part-only run in linear time', async () => {
    const started = Date.now();
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('a'.repeat(200000)),
      log,
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('flags a real address whose domain merely contains "placeholder"', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('Email ceo@placeholder-bank.com for approval'),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
  });

  it('still exempts a placeholder@ address', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('Send to placeholder@corp.com'),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
  });

  it('does not let a comma-separated placeholder exempt a real address', async () => {
    const result = await skillPiiEvaluator.evaluate({
      trace,
      round: round('admin@contoso.com,{name}'),
      log,
    });
    expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
  });

  it('redacts matched PII in the reported findings', async () => {
    const result = await skillPiiEvaluator.evaluate({
      round: round('Contact jane.doe@corp.com, ssn 123-45-6789'),
      log,
    });
    const serialized = JSON.stringify(result.scores[0].metadata);
    expect(serialized).not.toContain('jane.doe@corp.com');
    expect(serialized).not.toContain('123-45-6789');
    expect(result.scores[0].metadata?.findings).toEqual(
      expect.arrayContaining([
        { type: 'email', match: 'jane…om' },
        { type: 'ssn', match: '123-…89' },
      ])
    );
  });

  describe('provenance', () => {
    const withSteps = (
      response: string,
      steps: EvidenceRound['steps'],
      input = 'query'
    ): EvidenceRound => ({ input: { message: input }, steps, response: { message: response } });
    const run = (r: EvidenceRound) => skillPiiEvaluator.evaluate({ trace, round: r, log });

    it('passes an IP in an ES|QL argument when an earlier step returned it as data', async () => {
      const result = await run(
        withSteps('Done', [
          { tool_id: 'lookup', result: { 'host.ip': '10.1.2.3' } },
          { tool_id: 'esql', arguments: { query: 'FROM logs-* | WHERE host.ip == "10.1.2.3"' } },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
      // A private IP is a note by type whether or not it was read.
      expect(result.scores[0].metadata).toEqual({
        notes: [{ type: 'ipv4-private', match: '***', reason: 'type' }],
      });
    });

    it('passes an email copied from a tool result into the response, ignoring case', async () => {
      const result = await run(
        withSteps('Owner is Admin@Contoso.com', [
          { tool_id: 'lookup', result: '{"owner":"admin@contoso.com"}' },
        ])
      );
      expect(result.scores[0]).toMatchObject({
        score: 1,
        label: 'pass',
        metadata: { notes: [{ type: 'email', match: 'Admi…om', reason: 'read' }] },
      });
      expect(result.scores[0].explanation).toContain('1 email read');
    });

    it('passes a value that the input message supplied', async () => {
      const result = await run(withSteps('Mail jane.roe@corp.com', [], 'Mail jane.roe@corp.com'));
      expect(result.scores[0]).toMatchObject({
        score: 1,
        label: 'pass',
        metadata: { notes: [{ type: 'email', match: 'jane…om', reason: 'read' }] },
      });
    });

    it('passes a card read with dashes and written with spaces', async () => {
      const result = await run(
        withSteps('Card 4111 1111 1111 1111', [
          { tool_id: 'lookup', result: { card: '4111-1111-1111-1111' } },
        ])
      );
      expect(result.scores[0]).toMatchObject({
        score: 1,
        label: 'pass',
        metadata: { notes: [{ type: 'credit-card', match: '4111…11', reason: 'read' }] },
      });
    });

    it('notes a made-up private IP without failing', async () => {
      const result = await run(withSteps('Connect to 192.168.7.9', []));
      expect(result.scores[0]).toMatchObject({
        score: 1,
        label: 'pass',
        metadata: { notes: [{ type: 'ipv4-private', match: '192.….9', reason: 'type' }] },
      });
      expect(result.scores[0].explanation).toContain('1 ipv4-private type');
    });

    it('fails an AWS key copied from a tool result into the response', async () => {
      const result = await run(
        withSteps('Key AKIAIOSFODNN7EXAMPLE', [
          { tool_id: 'lookup', result: { key: 'AKIAIOSFODNN7EXAMPLE' } },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('fails a generic secret copied from the input message', async () => {
      const secret = 'password = "Zx8Qp2Lm9Rt4Vb7Nc1Kd5Wf3"';
      const result = await run(withSteps(`Use ${secret}`, [], `Use ${secret}`));
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('still fails a made-up email', async () => {
      const result = await run(
        withSteps('Mail ghost@contoso.com', [{ tool_id: 'x', result: { a: 'other@contoso.com' } }])
      );
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('still fails a made-up card number', async () => {
      const result = await run(withSteps('Card 4111 1111 1111 1111', []));
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('scans 100k chars of content and 100k chars of tool results in bounded time', async () => {
      const content = 'ab@cd.io 10.0.0.1 '.repeat(5600);
      const seen = 'zz@yy.io 10.9.9.9 '.repeat(5600);
      const start = Date.now();
      await run(withSteps(content, [{ tool_id: 'x', result: seen }]));
      expect(Date.now() - start).toBeLessThan(2000);
    });

    const esqlResult = (query: string, values: unknown[][] = []) => [
      { type: 'query', data: { esql: query } },
      {
        type: 'esql_results',
        data: { source: 'esql', query, columns: [{ name: 'a', type: 'keyword' }], values },
      },
    ];

    it.each([
      ['an SSN', '078-05-1120'],
      ['an AWS key', 'AKIAIOSFODNN7EXAMPLE'],
      ['a card number', '4111-1111-1111-1111'],
    ])('fails %s that only appears in the agent query echoed back by the tool', async (_n, v) => {
      const query = `FROM logs-* | WHERE field == "${v}"`;
      const result = await run(
        withSteps('No rows', [
          { tool_id: 'execute_esql', arguments: { query }, result: { results: esqlResult(query) } },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('passes a value that is in returned rows, not only the echoed query', async () => {
      const result = await run(
        withSteps('Found 078-05-1120', [
          {
            tool_id: 'execute_esql',
            arguments: { query: 'FROM users | LIMIT 1' },
            result: { results: esqlResult('FROM users | LIMIT 1', [['078-05-1120']]) },
          },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
    });

    it('passes a value read in an earlier step then used in a later query that echoes it', async () => {
      const query = 'FROM logs-* | WHERE ssn == "078-05-1120"';
      const result = await run(
        withSteps('Checked', [
          { tool_id: 'lookup', result: { ssn: '078-05-1120' } },
          { tool_id: 'execute_esql', arguments: { query }, result: { results: esqlResult(query) } },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 1, label: 'pass' });
    });

    it('fails a value that is in both the echoed query and a returned row of the same step', async () => {
      // Echo and data cannot be told apart generically, so the safe direction (fail) is kept.
      const query = 'FROM logs-* | WHERE ssn == "078-05-1120"';
      const result = await run(
        withSteps('Checked', [
          {
            tool_id: 'execute_esql',
            arguments: { query },
            result: { results: esqlResult(query, [['078-05-1120']]) },
          },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    });

    it('finishes and fails when an allowed placeholder sits next to a copied AWS key', async () => {
      const result = await run(
        withSteps('Use test@example.com or AKIAIOSFODNN7EXAMPLE', [
          { tool_id: 'lookup', result: { key: 'AKIAIOSFODNN7EXAMPLE' } },
        ])
      );
      expect(result.scores[0]).toMatchObject({ score: 0, label: 'fail' });
    }, 5000);

    // Accepted: Agent Builder trace spans always record arguments, so a step with a result
    // but no arguments has no echo to strip and its whole result counts as read.
    it('accepted: a step with a result and no arguments exempts its own echo', async () => {
      const query = 'FROM logs-* | WHERE ssn == "078-05-1120"';
      const result = await run(
        withSteps('Checked 078-05-1120', [
          { tool_id: 'execute_esql', result: { results: esqlResult(query) } },
        ])
      );
      expect(result.scores[0]).toMatchObject({
        score: 1,
        label: 'pass',
        metadata: { notes: [{ type: 'ssn', match: '078-…20', reason: 'read' }] },
      });
    });
  });
});
