/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { ESQLVariableType } from '@kbn/esql-types';
import { CUSTOM_CONTENT_MAX_TEMPLATE_BYTES } from '@kbn/custom-content-common';
import type { ModelProvider } from '@kbn/agent-builder-server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { createCustomContentTemplateResolver } from './custom_content_resolver';

const mockChatComplete = jest.fn();
const mockEsqlQuery = jest.fn();

const modelProvider = {
  getDefaultModel: jest.fn().mockResolvedValue({
    inferenceClient: { chatComplete: mockChatComplete },
  }),
} as unknown as ModelProvider;

const esClient = {
  asCurrentUser: {
    esql: { query: mockEsqlQuery },
  },
} as unknown as IScopedClusterClient;

const logger = { debug: jest.fn(), warn: jest.fn() } as unknown as Logger;

beforeEach(() => {
  jest.clearAllMocks();
  mockEsqlQuery.mockResolvedValue({ columns: [], values: [] });
});

describe('createCustomContentTemplateResolver — system prompt selection', () => {
  const resolve = createCustomContentTemplateResolver({ modelProvider, esClient, logger });

  it('uses the Liquid system prompt for a panel whose query is not changing', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ row["x"].value }}</div>' });

    await resolve({
      prompt: 'Change the colors',
      existingTemplate: '<div>{{ row["x"].value }}</div>',
      esqlQueries: ['FROM logs'],
    });

    expect(mockEsqlQuery).not.toHaveBeenCalled();

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain('Liquid template syntax');
    expect(systemArg).not.toContain('Output ONLY valid HTML');
  });

  it('asks both prompts for a root that fills the frame', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });

    await resolve({ prompt: 'Restyle', esqlQueries: ['FROM logs'] });
    await resolve({ prompt: 'A banner' });

    for (const [{ system }] of mockChatComplete.mock.calls) {
      expect(system).toContain('FRAME FILL');
      expect(system).toContain('flex: 1');
      expect(system).toContain('clamp()');
    }
  });

  it('does not sample ES when the query is not changing', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });

    await resolve({ prompt: 'Restyle', esqlQueries: ['FROM logs'] });

    expect(mockEsqlQuery).not.toHaveBeenCalled();
  });

  it('uses the static system prompt for a panel with no queries', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>hello</div>' });

    await resolve({ prompt: 'Show a KPI card' });

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain('Output ONLY valid HTML');
    expect(systemArg).not.toContain('Liquid template syntax');
  });

  it('teaches click-to-filter only in the prompt of a panel with data', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });

    await resolve({ prompt: 'Restyle', esqlQueries: ['FROM logs'] });
    await resolve({ prompt: 'A banner' });

    const [withData, withoutData] = mockChatComplete.mock.calls.map(([{ system }]) => system);
    expect(withData).toContain('CLICK TO FILTER');
    expect(withData).toContain('data-cc-action="filter"');
    expect(withData).toContain('ONLY when the request asks for it');
    expect(withData).toContain('a renamed one (`BY h = host`, RENAME), or one the query computes');
    expect(withData).toContain('Never a measure (COUNT, SUM, AVG, ...)');
    // A <div> or <span> cannot take the keyboard, so only a button is offered.
    expect(withData).toContain('on a <button>, never on a <div>, a <span> or an <a>');
    expect(withoutData).not.toContain('CLICK TO FILTER');
  });

  it('tells the model to quote an attribute value that comes from data, and why', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });

    await resolve({ prompt: 'Restyle', esqlQueries: ['FROM logs'] });

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain(
      'Always put an attribute value that comes from data in double quotes'
    );
    expect(systemArg).toContain('it ends at its first space');
  });

  it('tells the model which ways of writing a value are rejected', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });

    await resolve({ prompt: 'Restyle', esqlQueries: ['FROM logs'] });

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain('Write values with {{ }}');
    expect(systemArg).toContain('"raw" filter and the "echo" and "cycle" tags');
  });

  it('tells the model that form controls are removed only in a panel with a click-to-filter button', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>hello</div>' });

    await resolve({ prompt: 'Show a KPI card' });

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain(
      'A panel that has a click-to-filter button has its form controls (<form>, <input>, <textarea>, <select>, <label>) removed'
    );
    expect(systemArg).toContain('<details> with a <summary>');
    expect(systemArg).toContain('Any other panel may use them');
  });

  it('tells the model that links are only allowed to Dashboards and Discover', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>hello</div>' });

    await resolve({ prompt: 'Show a KPI card' });

    const systemArg: string = mockChatComplete.mock.calls[0][0].system;
    expect(systemArg).toContain('Links are only allowed to Dashboards and Discover');
    expect(systemArg).toContain('external URLs, is removed at render time');
    expect(systemArg).not.toContain('Do NOT use <a> anchor tags');
  });
});

describe('createCustomContentTemplateResolver — output validation', () => {
  const resolve = createCustomContentTemplateResolver({ modelProvider, esClient, logger });

  it('returns the template when the LLM output is valid HTML', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>hello</div>' });

    const result = await resolve({ prompt: 'Show a KPI' });

    expect(result.template).toBe('<div>hello</div>');
  });

  it('throws when the LLM output contains a <script> tag', async () => {
    mockChatComplete.mockResolvedValue({
      content: '<html><body><script>alert(1)</script></body></html>',
    });

    await expect(resolve({ prompt: 'Show a KPI' })).rejects.toThrow(
      'Generated template was rejected: contains a <script> tag.'
    );
  });

  it('throws when the LLM output exceeds the byte limit', async () => {
    const oversized = 'a'.repeat(CUSTOM_CONTENT_MAX_TEMPLATE_BYTES + 1);
    mockChatComplete.mockResolvedValue({ content: oversized });

    await expect(resolve({ prompt: 'Show a KPI' })).rejects.toThrow(
      `Generated template was rejected: exceeds the ${CUSTOM_CONTENT_MAX_TEMPLATE_BYTES}-byte limit.`
    );
  });

  it('asks the model once to fix a template that is not valid Liquid', async () => {
    mockChatComplete
      .mockResolvedValueOnce({ content: '<div>{% if true %}Hello</div>' })
      .mockResolvedValueOnce({ content: '<div>{% if true %}Hello{% endif %}</div>' });

    const result = await resolve({ prompt: 'Show a KPI' });

    expect(result.template).toBe('<div>{% if true %}Hello{% endif %}</div>');
    expect(mockChatComplete).toHaveBeenCalledTimes(2);
    const retryMessages = mockChatComplete.mock.calls[1][0].messages;
    expect(retryMessages).toHaveLength(3);
    expect(retryMessages[1]).toMatchObject({ content: '<div>{% if true %}Hello</div>' });
    expect(retryMessages[2].content).toContain('invalid Liquid syntax');
  });

  it('throws when the corrected template is still not valid Liquid', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{% if true %}Hello</div>' });

    await expect(resolve({ prompt: 'Show a KPI' })).rejects.toThrow(
      'Generated template was rejected: invalid Liquid syntax'
    );
    expect(mockChatComplete).toHaveBeenCalledTimes(2);
  });

  it('does not retry a template that is valid Liquid', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{% for r in rows %}x{% endfor %}</div>' });

    await resolve({ prompt: 'Show a KPI' });

    expect(mockChatComplete).toHaveBeenCalledTimes(1);
  });

  it('detects <SCRIPT> tags case-insensitively', async () => {
    mockChatComplete.mockResolvedValue({
      content: '<SCRIPT type="text/javascript">doEvil()</SCRIPT>',
    });

    await expect(resolve({ prompt: 'Show a KPI' })).rejects.toThrow(
      'Generated template was rejected: contains a <script> tag.'
    );
  });

  it('strips markdown code fences before storing the template', async () => {
    mockChatComplete.mockResolvedValue({
      content: '```html\n<div>hello</div>\n```',
    });

    const result = await resolve({ prompt: 'Show a KPI' });

    expect(result.template).toBe('<div>hello</div>');
    expect(result.template).not.toContain('```');
  });

  it('reads and strips the declared height', async () => {
    mockChatComplete.mockResolvedValue({
      content: '<!-- cc-height: 480 -->\n<div>hello</div>',
    });

    const result = await resolve({ prompt: 'Show a KPI' });

    expect(result.height).toBe(480);
    // The declaration is metadata about the template, not part of what renders.
    expect(result.template).toBe('<div>hello</div>');
  });

  // Fences are stripped by the resolver, so the declaration is only reachable through it.
  it('reads the declared height through a markdown fence', async () => {
    mockChatComplete.mockResolvedValue({
      content: '```html\n<!-- cc-height: 400 -->\n<div>hello</div>\n```',
    });

    const result = await resolve({ prompt: 'Show a KPI' });

    expect(result.height).toBe(400);
    expect(result.template).toBe('<div>hello</div>');
  });
});

describe('createCustomContentTemplateResolver — ES|QL sampling failures', () => {
  const resolve = createCustomContentTemplateResolver({ modelProvider, esClient, logger });

  const responseError = (type: string, statusCode: number, reason: string) =>
    new errors.ResponseError({
      statusCode,
      body: { error: { type, reason } },
      warnings: null,
      meta: {} as never,
    } as never);

  beforeEach(() => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });
  });

  // Without a sampled schema any generated template references invented columns, so every cause
  // fails rather than persisting a panel that only breaks at render time.
  it.each([
    [
      'a rejected query',
      responseError('verification_exception', 400, 'Unknown column [nope]'),
      /ES\|QL query is invalid: Unknown column \[nope\].*if it was generated, retry with a more specific description/,
    ],
    [
      'unparseable syntax',
      responseError('parsing_exception', 400, 'line 1:6: mismatched input'),
      /ES\|QL query is invalid: line 1:6: mismatched input/,
    ],
    [
      'a permission error',
      responseError('security_exception', 403, 'action [indices:data/read/esql] is unauthorized'),
      /No access to the index targeted by this ES\|QL query/,
    ],
    ['a transient cluster error', new Error('socket hang up'), /Could not sample.*socket hang up/],
  ])('fails with a cause-specific message on %s', async (_label, error, expected) => {
    mockEsqlQuery.mockRejectedValue(error);

    await expect(
      resolve({ prompt: 'Show revenue', esqlQueries: ['FROM logs'], changedQueries: [true] })
    ).rejects.toThrow(expected);
    expect(mockChatComplete).not.toHaveBeenCalled();
  });

  it('still generates a template when a valid query matches no rows', async () => {
    mockEsqlQuery.mockResolvedValue({ columns: [{ name: 'count', type: 'long' }], values: [] });

    await expect(
      resolve({ prompt: 'Show revenue', esqlQueries: ['FROM logs'], changedQueries: [true] })
    ).resolves.toMatchObject({ template: '<div>ok</div>' });
  });

  it('binds ?_tstart and ?_tend when sampling a time-picker query', async () => {
    await resolve({
      prompt: 'Show revenue',
      esqlQueries: ['FROM logs | WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend'],
      changedQueries: [true],
    });

    expect(mockEsqlQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        params: [{ _tstart: expect.any(String) }, { _tend: expect.any(String) }],
      })
    );
  });

  describe('time range', () => {
    const timePickerQuery = 'FROM logs | WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend';

    afterEach(() => {
      jest.useRealTimers();
    });

    it('samples over the time range it is given', async () => {
      await resolve({
        prompt: 'Show revenue',
        esqlQueries: [timePickerQuery],
        changedQueries: [true],
        timeRange: { from: '2024-03-10T11:00:00.000Z', to: '2024-03-10T12:00:00.000Z' },
      });

      expect(mockEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          params: [{ _tstart: '2024-03-10T11:00:00.000Z' }, { _tend: '2024-03-10T12:00:00.000Z' }],
        })
      );
    });

    it('samples over the last five years when it is given none', async () => {
      jest.useFakeTimers({ now: new Date('2024-03-10T12:00:00.000Z') });

      await resolve({
        prompt: 'Show revenue',
        esqlQueries: [timePickerQuery],
        changedQueries: [true],
      });

      expect(mockEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          params: [{ _tstart: '2019-03-10T12:00:00.000Z' }, { _tend: '2024-03-10T12:00:00.000Z' }],
        })
      );
    });
  });

  describe('control values', () => {
    const usesHost = 'FROM logs | WHERE host.name == ?host | STATS hits = COUNT(*)';
    const esqlVariables = [
      { key: 'host', value: 'web-1', type: ESQLVariableType.VALUES },
      { key: 'unused', value: 'nope', type: ESQLVariableType.VALUES },
    ];

    it('binds the control values the query uses', async () => {
      await resolve({
        prompt: 'Show hits',
        esqlQueries: [usesHost],
        changedQueries: [true],
        esqlVariables,
      });

      expect(mockEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({ params: [{ host: 'web-1' }] })
      );
    });

    it('binds the time range and the control values together', async () => {
      await resolve({
        prompt: 'Show hits',
        esqlQueries: [
          'FROM logs | WHERE @timestamp >= ?_tstart AND host.name == ?host | STATS hits = COUNT(*)',
        ],
        changedQueries: [true],
        esqlVariables,
      });

      expect(mockEsqlQuery).toHaveBeenCalledWith(
        expect.objectContaining({ params: [{ _tstart: expect.any(String) }, { host: 'web-1' }] })
      );
    });

    it('is unchanged for a query that uses a control when no values were provided', async () => {
      mockEsqlQuery.mockRejectedValue(new Error('Unknown query parameter [host]'));

      await expect(
        resolve({ prompt: 'Show hits', esqlQueries: [usesHost], changedQueries: [true] })
      ).rejects.toThrow(/Could not sample/);
      expect(mockEsqlQuery).toHaveBeenCalledWith(
        expect.not.objectContaining({ params: expect.anything() })
      );
    });

    it('does not run anything when the query is not changing, whatever the values', async () => {
      await resolve({
        prompt: 'Restyle',
        existingTemplate: '<div/>',
        esqlQueries: ['FROM logs'],
        esqlVariables,
      });

      expect(mockEsqlQuery).not.toHaveBeenCalled();
    });
  });

  it('sends no params for a query without time parameters', async () => {
    await resolve({ prompt: 'Show revenue', esqlQueries: ['FROM logs'], changedQueries: [true] });

    expect(mockEsqlQuery).toHaveBeenCalledWith(
      expect.not.objectContaining({ params: expect.anything() })
    );
  });
});

// A query that is not changing is not run, since the template that already reads it describes it. The
// model is given its text; a query that is new or changing is run too, so it gets its real columns.
describe('createCustomContentTemplateResolver — several queries', () => {
  const resolve = createCustomContentTemplateResolver({ modelProvider, esClient, logger });

  const columnsFor = (name: string) => ({ columns: [{ name, type: 'long' }], values: [[1]] });
  const contentOf = (call = 0): string => mockChatComplete.mock.calls[call][0].messages[0].content;

  beforeEach(() => {
    mockChatComplete.mockResolvedValue({ content: '<div>ok</div>' });
  });

  // A column that is a field of the index and one that is computed can look the same in a schema;
  // only the text of the query tells them apart.
  it('gives the model the text of a first query that is new or changing, before its schema', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('host'));

    await resolve({
      prompt: 'A list of hosts',
      esqlQueries: ['FROM logs | EVAL host = UPPER(host)'],
      changedQueries: [true],
    });

    const content = contentOf();
    expect(content).toContain('FROM logs | EVAL host = UPPER(host)');
    expect(content.indexOf('FROM logs')).toBeLessThan(content.indexOf('Data schema:'));
  });

  it('cuts the text of a first query that is very long', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('host'));

    await resolve({
      prompt: 'A list of hosts',
      esqlQueries: [`FROM logs | WHERE host == "${'x'.repeat(5000)}"`],
      changedQueries: [true],
    });

    expect(contentOf()).toContain('(truncated)');
  });

  it('runs none of the queries when refining a template whose queries are not changing', async () => {
    await resolve({
      prompt: 'Restyle',
      existingTemplate: '<div>{{ queries[1].rows.size }}</div>',
      esqlQueries: ['FROM main', 'FROM a', 'FROM b'],
    });

    expect(mockEsqlQuery).not.toHaveBeenCalled();
    expect(mockChatComplete).toHaveBeenCalledTimes(1);
  });

  it('gives the model the text of every query, and names how the template reads each', async () => {
    await resolve({
      prompt: 'Restyle',
      existingTemplate: '<div/>',
      esqlQueries: ['FROM main', 'FROM a | STATS n = COUNT()', 'FROM b'],
    });

    const content = contentOf();
    expect(content).toContain(
      "queries[1] — the template reads this query's rows as queries[1].rows"
    );
    expect(content).toContain('FROM a | STATS n = COUNT()');
    expect(content).toContain('queries[2]');
    expect(content).toContain('FROM b');
    expect(content).toContain('(not changing)');
    // The first query is read as `rows`, which the template already shows; it is not repeated.
    expect(content).not.toContain('FROM main');
  });

  it('runs only the main query when it is the one changing, and gives the others as text', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('total'));

    await resolve({
      prompt: 'Show it',
      esqlQueries: ['FROM main', 'FROM a', 'FROM b'],
      changedQueries: [true],
    });

    expect(mockEsqlQuery).toHaveBeenCalledTimes(1);
    expect(mockEsqlQuery.mock.calls[0][0].query).toContain('FROM main');
    const content = contentOf();
    expect(content).toContain('total (long)');
    expect(content).toContain('FROM a');
    expect(content).toContain('FROM b');
  });

  it('runs every query that is changing, all at once, and gives the model their columns', async () => {
    mockEsqlQuery
      .mockResolvedValueOnce(columnsFor('total'))
      .mockResolvedValueOnce(columnsFor('host_count'));

    await resolve({
      prompt: 'Show it',
      esqlQueries: ['FROM main', 'FROM a', 'FROM b'],
      changedQueries: [true, false, true],
    });

    expect(mockEsqlQuery.mock.calls.map(([{ query }]) => query.split('\n')[0])).toEqual([
      'FROM main',
      'FROM b',
    ]);
    const content = contentOf();
    expect(content).toContain('total (long)');
    expect(content).toContain('host_count (long)');
    expect(content).toContain('queries[2]');
    // The one that is not changing stays text only.
    expect(content).toContain(
      "queries[1] — the template reads this query's rows as queries[1].rows (not changing)"
    );
  });

  it('shows only the start of the text of a very long query after the first, even on a restyle', async () => {
    await resolve({
      prompt: 'Restyle',
      existingTemplate: '<div>{{ queries[1].rows.size }}</div>',
      esqlQueries: ['FROM main', `FROM a | WHERE x IN (${'1, '.repeat(50000)})`],
      changedQueries: [false, false],
    });

    const content = contentOf();
    expect(content).toContain('(truncated)');
    expect(content.length).toBeLessThan(15000);
  });

  it('shows a query that fits in full', async () => {
    await resolve({
      prompt: 'Restyle',
      existingTemplate: '<div>{{ queries[1].rows.size }}</div>',
      esqlQueries: ['FROM main', 'FROM metrics | LIMIT 5'],
      changedQueries: [false, false],
    });

    expect(contentOf()).toContain('FROM metrics | LIMIT 5');
    expect(contentOf()).not.toContain('(truncated)');
  });

  it('gives the columns of a changing query after the first even when the first is not changing', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('p95'));

    await resolve({
      prompt: 'Add the p95 to the second table',
      existingTemplate: '<div>{{ queries[1].rows.size }}</div>',
      esqlQueries: ['FROM main', 'FROM a | STATS p95 = PERCENTILE(x, 95)'],
      changedQueries: [false, true],
    });

    expect(mockEsqlQuery).toHaveBeenCalledTimes(1);
    expect(contentOf()).toContain('p95 (long)');
    expect(contentOf()).toContain('Update instructions: Add the p95 to the second table');
  });

  it('still tells the model about a changing later query when there is no template yet', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('p95'));

    await resolve({
      prompt: 'Show the p95',
      esqlQueries: ['FROM main', 'FROM a | STATS p95 = PERCENTILE(x, 95)'],
      changedQueries: [false, true],
    });

    expect(contentOf()).toContain('Show the p95');
    expect(contentOf()).toContain('p95 (long)');
  });

  it('names the query that cannot be sampled when the panel has several, and not otherwise', async () => {
    mockEsqlQuery.mockRejectedValue(new Error('socket hang up'));

    await expect(
      resolve({ prompt: 'x', esqlQueries: ['FROM main', 'FROM a'], changedQueries: [false, true] })
    ).rejects.toThrow(/^Query 2 \(queries\[1\]\): Could not sample.*socket hang up/);
    await expect(
      resolve({ prompt: 'x', esqlQueries: ['FROM main'], changedQueries: [true] })
    ).rejects.toThrow(/^Could not sample.*socket hang up/);
    expect(mockChatComplete).not.toHaveBeenCalled();
  });

  it('teaches the model about queries[n] only when the panel has additional queries', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('hits'));

    await resolve({ prompt: 'Show it', esqlQueries: ['FROM main'], changedQueries: [true] });
    expect(mockChatComplete.mock.calls[0][0].system).not.toContain('MULTIPLE QUERIES');

    await resolve({
      prompt: 'Show it',
      esqlQueries: ['FROM main', 'FROM a'],
      changedQueries: [true],
    });
    const system: string = mockChatComplete.mock.calls[1][0].system;
    expect(system).toContain('MULTIPLE QUERIES');
    expect(system).toContain('queries[1]');
    expect(system).toContain('Keep every existing reference to queries[n]');
    expect(system).toContain('{% if queries[n].loading %}<div class="cc-skeleton"');
  });

  it('gives the guidance to a style-only refinement too, which is what keeps the references', async () => {
    await resolve({
      prompt: 'Restyle',
      existingTemplate: '<div>{{ queries[1].rows.size }}</div>',
      esqlQueries: ['FROM main', 'FROM a'],
    });

    expect(mockChatComplete.mock.calls[0][0].system).toContain('MULTIPLE QUERIES');
    const content: string = mockChatComplete.mock.calls[0][0].messages[0].content;
    expect(content).toContain('Current template');
  });

  // The prompt of a panel with one query must stay what it was: nothing about `queries` until the
  // panel actually has more than one.
  it('does not mention queries[n] in the system prompt of a single-query panel', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('hits'));

    await resolve({ prompt: 'Show it', esqlQueries: ['FROM main'], changedQueries: [true] });
    await resolve({ prompt: 'Restyle', existingTemplate: '<div/>', esqlQueries: ['FROM main'] });

    for (const [{ system }] of mockChatComplete.mock.calls) {
      expect(system).not.toContain('queries');
    }
  });

  it('does not change what a single-query panel sends to the model', async () => {
    mockEsqlQuery.mockResolvedValue(columnsFor('hits'));

    await resolve({ prompt: 'Show it', esqlQueries: ['FROM main'], changedQueries: [true] });

    const content: string = mockChatComplete.mock.calls[0][0].messages[0].content;
    expect(content).not.toContain('further queries');
    expect(content).toContain('Data schema:');
  });
});

describe('createCustomContentTemplateResolver — removed queries', () => {
  const resolve = createCustomContentTemplateResolver({ modelProvider, esClient, logger });
  const contentOf = (call = 0): string => mockChatComplete.mock.calls[call][0].messages[0].content;
  const DATA_TEMPLATE = '<div>{% for row in rows %}{{ row["c"].value }}{% endfor %}</div>';

  it('tells the model a panel left without queries is plain HTML, and sends no empty instructions', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>Requests</div>' });

    await resolve({ prompt: '', existingTemplate: DATA_TEMPLATE, removedQueries: [0] });

    const content = contentOf();
    expect(content).toContain('STATIC PANEL');
    expect(content).toContain('Liquid is not rendered');
    expect(content).not.toContain('Update instructions');
    expect(content).not.toContain('QUERIES REMOVED');
  });

  it('keeps the instructions next to the note when there is a prompt', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>Requests</div>' });

    await resolve({ prompt: 'Keep the title', existingTemplate: DATA_TEMPLATE });

    expect(contentOf()).toContain('STATIC PANEL');
    expect(contentOf()).toContain('Update instructions: Keep the title');
  });

  it('names the removed query and how the later ones are read now', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ rows.size }}</div>' });

    await resolve({
      prompt: '',
      esqlQueries: ['FROM second', 'FROM third'],
      changedQueries: [false, false],
      removedQueries: [0],
      movedQueries: [
        { from: 1, to: 0 },
        { from: 2, to: 1 },
      ],
      existingTemplate: DATA_TEMPLATE,
    });

    const content = contentOf();
    expect(content).toContain('QUERIES REMOVED');
    expect(content).toContain('names below are the ones the CURRENT template uses');
    expect(content).toContain('The query read as `rows`, `max` or `queries[0]` was removed');
    expect(content).toContain(
      'The query read as `queries[1]` (and its `.rows` and `.max`) is now read as `rows` / `max`'
    );
    expect(content).toContain(
      'The query read as `queries[2]` (and its `.rows` and `.max`) is now read as `queries[1]`'
    );
    expect(content).not.toContain('is a new or changed query');
    expect(content).not.toContain('STATIC PANEL');
  });

  it('says when a freed name now belongs to a new query, so its section is not deleted', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ rows.size }}</div>' });

    await resolve({
      prompt: 'Show the status codes instead of the hosts',
      esqlQueries: ['FROM main', 'FROM codes'],
      changedQueries: [false, true],
      removedQueries: [1],
      movedQueries: [],
      existingTemplate: DATA_TEMPLATE,
    });

    expect(contentOf()).toContain(
      'After this edit `queries[1]` is a new or changed query, described in this request, not the removed one'
    );
  });

  it('lets the multi-query rules give way to removals the request describes', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ rows.size }}</div>' });

    await resolve({
      prompt: '',
      esqlQueries: ['FROM main', 'FROM third'],
      changedQueries: [false, false],
      removedQueries: [1],
      movedQueries: [{ from: 2, to: 1 }],
      existingTemplate: DATA_TEMPLATE,
    });

    expect(mockChatComplete.mock.calls[0][0].system).toContain(
      'unless the user asks to remove it or the request says queries were removed or moved'
    );
  });

  it('asks the model to use a changed later query even without a prompt', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ rows.size }}</div>' });

    await resolve({
      prompt: '',
      esqlQueries: ['FROM main', 'FROM codes'],
      changedQueries: [false, true],
      existingTemplate: DATA_TEMPLATE,
    });

    expect(contentOf()).toContain('Update the template to use the changed queries described above');
    expect(contentOf()).not.toContain('Update instructions');
  });

  it('says nothing about removals on an edit that removed nothing', async () => {
    mockChatComplete.mockResolvedValue({ content: '<div>{{ rows.size }}</div>' });

    await resolve({
      prompt: 'Restyle',
      esqlQueries: ['FROM logs'],
      existingTemplate: DATA_TEMPLATE,
    });

    expect(contentOf()).not.toContain('QUERIES REMOVED');
    expect(contentOf()).not.toContain('STATIC PANEL');
  });

  it('asks once more when a panel that lost its queries gets Liquid back, then rejects it', async () => {
    mockChatComplete
      .mockResolvedValueOnce({ content: DATA_TEMPLATE })
      .mockResolvedValueOnce({ content: '<div>Requests</div>' });

    const { template } = await resolve({
      prompt: '',
      existingTemplate: DATA_TEMPLATE,
      removedQueries: [0],
    });

    expect(template).toBe('<div>Requests</div>');
    const retryMessages = mockChatComplete.mock.calls[1][0].messages;
    expect(retryMessages[retryMessages.length - 1].content).toContain('shown as plain HTML');

    mockChatComplete.mockResolvedValue({ content: DATA_TEMPLATE });
    await expect(
      resolve({ prompt: '', existingTemplate: DATA_TEMPLATE, removedQueries: [0] })
    ).rejects.toThrow('Generated template was rejected: the panel has no query');
  });

  it('keeps a new static panel that shows Liquid as text, since it never had data', async () => {
    mockChatComplete.mockResolvedValue({ content: '<code>{{ rows.size }}</code>' });

    const { template } = await resolve({ prompt: 'Show the Liquid syntax for a row count' });

    expect(template).toBe('<code>{{ rows.size }}</code>');
    expect(mockChatComplete).toHaveBeenCalledTimes(1);
  });

  it('asks once more when the template reads a query the panel no longer has', async () => {
    mockChatComplete
      .mockResolvedValueOnce({
        content: '{% for r in queries[1].rows %}{{ r.host.value }}{% endfor %}',
      })
      .mockResolvedValueOnce({ content: '{% for r in rows %}{{ r.host.value }}{% endfor %}' });

    const { template } = await resolve({
      prompt: '',
      esqlQueries: ['FROM hosts'],
      changedQueries: [false],
      removedQueries: [0],
      movedQueries: [{ from: 1, to: 0 }],
      existingTemplate: DATA_TEMPLATE,
    });

    expect(template).toBe('{% for r in rows %}{{ r.host.value }}{% endfor %}');
    const retryMessages = mockChatComplete.mock.calls[1][0].messages;
    expect(retryMessages[retryMessages.length - 1].content).toContain(
      'it reads queries[1], but the panel has only 1 query'
    );
  });
});
