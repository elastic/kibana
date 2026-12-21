/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomContentTaskOutput, StoredCustomContent } from '../custom_content_output';
import type { CustomContentDatasetExample, CustomContentEvaluator } from '../types';
import {
  createClickToFilterEvaluator,
  createFilterButtonLabelEvaluator,
  readFilterButtons,
} from './click_to_filter';
import { createDataExpectationEvaluator } from './data_expectation';
import { createEditEvaluator } from './edit';
import { createLoadingStatesEvaluator } from './loading_states';
import { createQueriesUsedEvaluator } from './queries_used';
import { createQueryCountEvaluator } from './query_count';
import { createQueryGroupingEvaluator, readGroupings } from './query_grouping';
import { createQueryContentsEvaluator } from './query_contents';
import { createRowLimitEvaluator, readLimit } from './row_limit';
import { createRowOrderEvaluator, labelsInOrder } from './row_order';
import { createTemplateColumnsEvaluator } from './template_columns';
import { readColumnReferencesByQuery } from './template_column_references';
import { createDataEditAppliedEvaluator, findMeasureColumns } from './edit_applied';
import { createStyleEditJudge } from './style_edit_judge';
import { createTemplateValidityEvaluator } from './template_validity';

const outputWith = (
  after: StoredCustomContent | undefined,
  overrides: Partial<CustomContentTaskOutput> = {}
): CustomContentTaskOutput => ({
  errors: [],
  messages: [],
  after,
  attachmentId: 'att-1',
  versionCount: 1,
  turns: 1,
  storedIn: 'visualization' as const,
  toolIds: [] as string[],
  visualizations: [],
  otherRenderers: [] as string[],
  prompts: [],
  ...overrides,
});

const run = (
  evaluator: CustomContentEvaluator,
  output: CustomContentTaskOutput,
  expected: CustomContentDatasetExample['output'] = { data: 'query' }
) =>
  evaluator.evaluate({
    input: { question: 'q' },
    output,
    expected,
    metadata: {},
  });

const QUERY = 'FROM logs | STATS count = COUNT(*) BY host | LIMIT 100';

describe('Custom Content Template', () => {
  const evaluator = createTemplateValidityEvaluator();

  it('fails a template whose Liquid block is not closed', async () => {
    const result = await run(
      createTemplateValidityEvaluator(),
      outputWith({ template: '<div>{% if true %}Hello</div>' })
    );
    expect(result.score).toBeLessThan(1);
    expect(result.explanation).toContain('valid Liquid');
  });

  it('accepts a template that loops over the rows', async () => {
    const result = await run(
      createTemplateValidityEvaluator(),
      outputWith({
        esql: 'FROM logs',
        template: '<ul>{% for r in rows %}<li>{{ r["host"].value }}</li>{% endfor %}</ul>',
      })
    );
    expect(result.score).toBe(1);
  });

  it('passes a script-free template within the limits', async () => {
    const result = await run(evaluator, outputWith({ template: '<p>hi</p>', height: 320 }));
    expect(result.score).toBe(1);
  });

  it.each([
    ['no panel', undefined],
    ['an empty template', { template: '  ' }],
    ['a script tag', { template: '<script>alert(1)</script>' }],
    ['a height below the minimum', { template: '<p>x</p>', height: 50 }],
    ['a height above the maximum', { template: '<p>x</p>', height: 5000 }],
  ])('fails %s', async (_, panel) => {
    const result = await run(evaluator, outputWith(panel));
    expect(result.score).toBeLessThan(1);
  });
});

describe('Custom Content Template on a panel without a query', () => {
  it('fails a static panel whose template still reads data, which would show as raw text', async () => {
    const result = await run(
      createTemplateValidityEvaluator(),
      outputWith({ template: '<div>{% for r in rows %}{{ r.c.value }}{% endfor %}</div>' }),
      { data: 'static' }
    );
    expect(result.score).toBeLessThan(1);
    expect(result.explanation).toContain('no Liquid tags');
  });

  it('passes a static panel of plain HTML and a data panel that uses Liquid', async () => {
    expect(
      (
        await run(createTemplateValidityEvaluator(), outputWith({ template: '<p>Hi</p>' }), {
          data: 'static',
        })
      ).score
    ).toBe(1);
    expect(
      (
        await run(
          createTemplateValidityEvaluator(),
          outputWith({ esql: 'FROM logs', template: '{{ rows.size }}' })
        )
      ).score
    ).toBe(1);
  });
});

describe('missing panel diagnostics', () => {
  it('names the tools and other renderers when no panel was stored', async () => {
    const result = await run(
      createTemplateValidityEvaluator(),
      outputWith(undefined, {
        toolIds: ['load_skill', 'platform.core.create_visualization'],
        otherRenderers: ['lens'],
      })
    );

    expect(result).toMatchObject({ score: 0, label: 'no-panel' });
    expect(result.explanation).toContain('It created: lens.');
    expect(result.explanation).toContain('load_skill, platform.core.create_visualization');
  });
});

describe('Custom Content Data', () => {
  const evaluator = createDataExpectationEvaluator();

  it('accepts a query where data is expected and none where static is expected', async () => {
    expect((await run(evaluator, outputWith({ esql: QUERY }), { data: 'query' })).score).toBe(1);
    expect((await run(evaluator, outputWith({ template: '<p/>' }), { data: 'static' })).score).toBe(
      1
    );
  });

  it('rejects a stray query on a static panel and a missing query on a data panel', async () => {
    const stray = await run(evaluator, outputWith({ esql: 'ROW title = "Web Traffic Overview"' }), {
      data: 'static',
    });
    expect(stray).toMatchObject({ score: 0, label: 'unexpected-query' });

    const missing = await run(evaluator, outputWith({ template: '<p/>' }), { data: 'query' });
    expect(missing).toMatchObject({ score: 0, label: 'missing-query' });
  });

  it('fails when no panel was stored', async () => {
    expect((await run(evaluator, outputWith(undefined))).score).toBe(0);
  });

  it('checks where the panel is stored when the example says so', async () => {
    const dashboard = outputWith({ esql: QUERY }, { storedIn: 'dashboard' });
    expect((await run(evaluator, dashboard, { data: 'query', storedIn: 'dashboard' })).score).toBe(
      1
    );
    expect(
      await run(evaluator, dashboard, { data: 'query', storedIn: 'visualization' })
    ).toMatchObject({
      score: 0,
      label: 'wrong-storage',
    });
    expect((await run(evaluator, dashboard, { data: 'query' })).score).toBe(1);
  });
});

describe('Custom Content Query Contents', () => {
  const evaluator = createQueryContentsEvaluator();

  it('skips examples without expected text', async () => {
    expect((await run(evaluator, outputWith({ esql: QUERY }))).score).toBeNull();
  });

  it('ignores case and whitespace', async () => {
    const result = await run(evaluator, outputWith({ esql: 'FROM   logs\n| STATS c = COUNT(*)' }), {
      data: 'query',
      queryContains: ['from logs', 'stats c = count(*)'],
    });
    expect(result.score).toBe(1);
  });

  it('ignores backticks and spacing inside an expression', async () => {
    const result = await run(
      evaluator,
      outputWith({ esql: 'FROM logs | STATS avg_bytes = AVG( `bytes` ) BY `machine.os`' }),
      { data: 'query', queryContains: ['AVG(bytes)', 'machine.os'] }
    );
    expect(result.score).toBe(1);
  });

  it('reports the missing text', async () => {
    const result = await run(evaluator, outputWith({ esql: QUERY }), {
      data: 'query',
      queryContains: ['BY host', 'BY machine.os'],
    });
    expect(result.score).toBe(0.5);
    expect(result.metadata).toMatchObject({ missing: ['BY machine.os'] });
  });

  it('finds the text in any query of the panel', async () => {
    const result = await run(evaluator, outputWith({ esqls: [QUERY, 'FROM logs | LIMIT 8'] }), {
      data: 'query',
      queryContains: ['BY host', 'LIMIT 8'],
    });
    expect(result.score).toBe(1);
  });
});

describe('Custom Content Row Limit', () => {
  const evaluator = createRowLimitEvaluator();

  it('reads the last LIMIT of a query', () => {
    expect(readLimit('FROM a | LIMIT 5 | KEEP x | LIMIT 100')).toBe(100);
    expect(readLimit('FROM a | STATS c = COUNT(*)')).toBeUndefined();
  });

  it('rejects the chart default of 10 when no limit is declared', async () => {
    const result = await run(evaluator, outputWith({ esql: 'FROM a | LIMIT 10' }));
    expect(result).toMatchObject({ score: 0, label: 'chart-default-limit' });
  });

  it('accepts other limits and queries without one', async () => {
    expect((await run(evaluator, outputWith({ esql: 'FROM a | LIMIT 100' }))).score).toBe(1);
    expect((await run(evaluator, outputWith({ esql: 'FROM a | LIMIT 50' }))).score).toBe(1);
    expect((await run(evaluator, outputWith({ esql: 'FROM a | STATS c = COUNT(*)' }))).score).toBe(
      1
    );
  });

  it('requires the declared limit exactly', async () => {
    const declared = { data: 'query' as const, limit: 5 };
    expect((await run(evaluator, outputWith({ esql: 'FROM a | LIMIT 5' }), declared)).score).toBe(
      1
    );
    expect((await run(evaluator, outputWith({ esql: 'FROM a | LIMIT 10' }), declared)).score).toBe(
      0
    );
  });

  it('skips a panel without a query', async () => {
    expect((await run(evaluator, outputWith({ template: '<p/>' }))).score).toBeNull();
  });

  describe('with several queries', () => {
    const panel = {
      esqls: ['FROM a | STATS c = COUNT(*)', 'FROM a | STATS c = COUNT(*) BY h | LIMIT 5'],
    };
    const declared = { data: 'query' as const, limit: 5 };

    it('matches a declared limit to a query whatever its position', async () => {
      expect((await run(evaluator, outputWith(panel), declared)).score).toBe(1);
      expect(
        (await run(evaluator, outputWith({ esqls: [...panel.esqls].reverse() }), declared)).score
      ).toBe(1);
    });

    it('fails when no query has the declared limit', async () => {
      const result = await run(
        evaluator,
        outputWith({ esqls: ['FROM a | LIMIT 100', 'FROM b | LIMIT 3'] }),
        declared
      );
      expect(result).toMatchObject({ score: 0.5, label: 'wrong-limit' });
    });

    it('still rejects the chart default on a query the declared limit does not match', async () => {
      const result = await run(
        evaluator,
        outputWith({ esqls: ['FROM a | LIMIT 10', 'FROM b | LIMIT 5'] }),
        declared
      );
      expect(result).toMatchObject({ score: 0.5, label: 'chart-default-limit' });
    });

    it('matches each of several declared limits to a different query', async () => {
      const both = { data: 'query' as const, limit: [5, 8] };
      expect(
        (
          await run(
            evaluator,
            outputWith({ esqls: ['FROM a | LIMIT 8', 'FROM b | LIMIT 5'] }),
            both
          )
        ).score
      ).toBe(1);
      expect(
        (
          await run(
            evaluator,
            outputWith({ esqls: ['FROM a | LIMIT 5', 'FROM b | LIMIT 5'] }),
            both
          )
        ).score
      ).toBe(0.5);
    });

    it('checks every query for the chart default when no limit is declared', async () => {
      const result = await run(
        evaluator,
        outputWith({ esqls: ['FROM a | STATS c = COUNT(*)', 'FROM b | LIMIT 10'] })
      );
      expect(result).toMatchObject({ score: 0.5, label: 'chart-default-limit' });
    });
  });
});

describe('Custom Content Row Order', () => {
  it('matches labels in order, ignoring case and decoration', () => {
    expect(
      labelsInOrder(
        ['1. Total Flights', '2. Delayed', 'Cancelled'],
        ['total', 'delayed', 'cancelled']
      )
    ).toBe(true);
    expect(
      labelsInOrder(['Cancelled', 'Total', 'Delayed'], ['total', 'delayed', 'cancelled'])
    ).toBe(false);
    expect(labelsInOrder(['Total', 'Delayed'], ['total', 'delayed', 'cancelled'])).toBe(false);
  });

  it('matches whole words only', () => {
    expect(labelsInOrder(['Subtotal', 'Delayed', 'Cancelled'], ['total', 'delayed'])).toBe(false);
    expect(labelsInOrder(['Total (all)', 'Delayed'], ['total (all)', 'delayed'])).toBe(true);
  });

  const expected = { data: 'query' as const, rowOrder: ['total', 'delayed', 'cancelled'] };
  const runWith = (result: {
    columns: Array<{ name: string; type: string }>;
    values: unknown[][];
  }) =>
    run(
      createRowOrderEvaluator({ runQuery: jest.fn().mockResolvedValue(result) }),
      outputWith({ esql: 'FROM flights' }),
      expected
    );

  it('passes rows listed in the requested order', async () => {
    const result = await runWith({
      columns: [
        { name: 'Step', type: 'keyword' },
        { name: 'Count', type: 'long' },
      ],
      values: [
        ['Total Flights', 13000],
        ['Delayed Flights', 2500],
        ['Cancelled Flights', 600],
      ],
    });
    expect(result.score).toBe(1);
  });

  it('fails a funnel sorted by value or returned as one wide row', async () => {
    const sorted = await runWith({
      columns: [{ name: 'Step', type: 'keyword' }],
      values: [['Delayed'], ['Total'], ['Cancelled']],
    });
    expect(sorted.score).toBe(0);

    const wide = await runWith({
      columns: [
        { name: 'Total Flights', type: 'long' },
        { name: 'Delayed Flights', type: 'long' },
        { name: 'Cancelled Flights', type: 'long' },
      ],
      values: [[13000, 2500, 600]],
    });
    expect(wide.score).toBe(0);
  });

  it('reports a query that fails to run', async () => {
    const result = await run(
      createRowOrderEvaluator({ runQuery: jest.fn().mockRejectedValue(new Error('boom')) }),
      outputWith({ esql: 'FROM flights' }),
      expected
    );
    expect(result).toMatchObject({ score: 0, label: 'query-failed' });
  });

  it('skips examples without an expected order', async () => {
    const result = await run(
      createRowOrderEvaluator({ runQuery: jest.fn() }),
      outputWith({ esql: 'FROM flights' })
    );
    expect(result.score).toBeNull();
  });
});

describe('Custom Content Template Columns', () => {
  const readColumnReferences = (template: string) =>
    readColumnReferencesByQuery(template).get(0) ?? [];

  it('reads the columns the template references', () => {
    expect(
      readColumnReferences(
        '{% for row in rows %}{{ row["Request Count"].value }} {{ row[\'Error Rate\'].pct }}{% endfor %}{{ max["Request Count"] }}'
      )
    ).toEqual(['Request Count', 'Error Rate']);
  });

  it('reads columns with dot access and any loop variable name, never a cell property', () => {
    expect(
      readColumnReferences(
        '{% for r in rows %}{{ r.requests.value }} {{ r.avg_bytes.pct }}{% endfor %}'
      )
    ).toEqual(['requests', 'avg_bytes']);
    expect(
      readColumnReferences('{% for row in rows %}{{ row.requests.value }}{% endfor %}')
    ).not.toContain('value');
  });

  it('does not take loop counters or assigned cells for columns', () => {
    expect(
      readColumnReferences(
        '{% for r in rows %}#{{ forloop.index }} {{ r["host"].value }}{% assign cell = r["bytes"] %}{{ cell.value }}{% endfor %}'
      )
    ).toEqual(['host', 'bytes']);
  });

  it('reads columns of an indexed row', () => {
    expect(
      readColumnReferences(
        '{{ rows[0]["host"].value }} {{ rows.first.bytes.value }} {{ rows.size }}'
      )
    ).toEqual(['host', 'bytes']);
  });

  it('reads nothing from a template that does not parse or does not loop over rows', () => {
    expect(readColumnReferences('<div>{% if true %}x</div>')).toEqual([]);
    expect(readColumnReferences('<p>{{ rows.size }}</p>')).toEqual([]);
  });

  const withColumns = (names: string[]) =>
    createTemplateColumnsEvaluator({
      runQuery: jest
        .fn()
        .mockResolvedValue({ columns: names.map((name) => ({ name, type: 'long' })) }),
    });
  const panel = {
    esql: 'FROM logs',
    template:
      '{% for row in rows %}{{ row["Request Count"].value }}{{ row["Error Rate"].value }}{% endfor %}',
  };

  it('passes when every referenced column is returned', async () => {
    expect((await run(withColumns(['Request Count', 'Error Rate']), outputWith(panel))).score).toBe(
      1
    );
  });

  it('reports referenced columns the query does not return', async () => {
    const result = await run(withColumns(['Request Count']), outputWith(panel));
    expect(result.score).toBe(0.5);
    expect(result.metadata).toMatchObject({ missing: ['Error Rate'] });
  });

  it('fails a template that reads a row by position', async () => {
    const template = '{% for r in rows %}{{ r[0].value }}{% endfor %}';
    const result = await run(withColumns(['host']), outputWith({ esql: 'FROM logs', template }));
    expect(result).toMatchObject({ score: 0, label: 'unbound-columns' });
    expect(result.metadata).toMatchObject({ missing: ['0'] });
  });

  it('checks columns read with dot access too', async () => {
    const template = '{% for r in rows %}<p>{{ r.host.value }}</p>{% endfor %}';
    expect(
      (await run(withColumns(['host']), outputWith({ esql: 'FROM logs', template }))).score
    ).toBe(1);
    expect(
      (await run(withColumns(['other']), outputWith({ esql: 'FROM logs', template }))).score
    ).toBe(0);
  });

  it('skips a static panel and a template that reads no columns', async () => {
    expect((await run(withColumns([]), outputWith({ template: '<p/>' }))).score).toBeNull();
    expect(
      (await run(withColumns([]), outputWith({ esql: 'FROM logs', template: '<p>hi</p>' }))).score
    ).toBeNull();
  });
});

describe('Template columns of several queries', () => {
  it('reads the columns of each query the template reads', () => {
    const template =
      '{% for r in rows %}{{ r.requests.value }}{% endfor %}' +
      '{% for h in queries[1].rows %}{{ h.host.value }}{{ h["count"].value }}{% endfor %}' +
      '{{ queries[2].max["code"] }}{{ queries[1].rows[0].host.value }}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['requests']],
      [1, ['host', 'count']],
      [2, ['code']],
    ]);
  });

  it('keeps a loop variable reused for another query apart', () => {
    const template =
      '{% for r in rows %}{{ r.a.value }}{% endfor %}{% for r in queries[1].rows %}{{ r.b.value }}{% endfor %}{% for r in rows %}{{ r.c.value }}{% endfor %}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['a', 'c']],
      [1, ['b']],
    ]);
  });

  it('reads nested loops over different queries', () => {
    const template =
      '{% for a in rows %}{{ a.x.value }}{% for b in queries[1].rows %}{{ b.y.value }}{% endfor %}{{ a.z.value }}{% endfor %}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['x', 'z']],
      [1, ['y']],
    ]);
  });

  it('notes a query that is only counted, without columns', () => {
    expect([...readColumnReferencesByQuery('{{ queries[1].rows.size }}')]).toEqual([[1, []]]);
  });

  it('notes a query only read in the header of a loop', () => {
    expect([
      ...readColumnReferencesByQuery('{% for i in (1..queries[1].rows.size) %}x{% endfor %}'),
    ]).toEqual([[1, []]]);
  });

  it('reads the column of a row picked by a variable index', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% for i in (0..2) %}{{ rows[i].host.value }}{{ queries[1].rows[forloop.index0].code }}{% endfor %}'
      ),
    ]).toEqual([
      [0, ['host']],
      [1, ['code']],
    ]);
  });

  it('keeps reading a bracket key when a string literal follows it in the same tag', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% for r in rows %}{{ r["host"].value | default: "-" }}{% if r["status"].value == "OK" %}x{% endif %}{% endfor %}'
      ),
    ]).toEqual([[0, ['host', 'status']]]);
  });

  it('binds a loop over a bracket-quoted rows key to its query', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% for r in queries[1]["rows"] %}{{ r.host.value }}{% endfor %}'
      ),
    ]).toEqual([[1, ['host']]]);
  });

  it('ignores inline comments', () => {
    expect([
      ...readColumnReferencesByQuery('{% # source: queries[1].rows %}{{ rows[0].a }}'),
    ]).toEqual([[0, ['a']]]);
  });

  it('reads a tablerow like a loop', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% tablerow r in queries[1].rows cols:2 %}{{ r.host.value }}{% endtablerow %}'
      ),
    ]).toEqual([[1, ['host']]]);
  });

  it('reads loops inside conditions, and inside the else branch of another loop', () => {
    const template =
      '{% if rows.size > 0 %}{% for r in rows %}{{ r.a.value }}{% endfor %}{% endif %}' +
      '{% case kind %}{% when "x" %}{% for r in queries[1].rows %}{{ r.b.value }}{% endfor %}{% endcase %}' +
      '{% for r in queries[2].rows %}{{ r.c.value }}{% else %}{% for r in rows %}{{ r.d.value }}{% endfor %}{% endfor %}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['a', 'd']],
      [1, ['b']],
      [2, ['c']],
    ]);
  });

  it('reads a realistic panel: cards, a badge condition and a table over another query', () => {
    const template = `
      {% comment %}{{ queries[5].rows[0].ignored }}{% endcomment %}
      <div>{% for card in rows %}
        <b>{{ card["Total Requests"].value | default: "-" | number_with_delimiter }}</b>
        {% if card["Error Rate"].value > 5 %}<i>Warning</i>{% else %}<i>OK</i>{% endif %}
        <span style="width:{{ card["Total Requests"].pct }}%"></span>
      {% endfor %}</div>
      <table>{% for h in queries[1].rows %}<tr><td>{{ h.host.value }}</td><td>{{ h.count.value }}</td></tr>{% endfor %}</table>
      {% if queries[1].rows.size == 0 %}No hosts{% endif %}`;
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['Total Requests', 'Error Rate']],
      [1, ['host', 'count']],
    ]);
  });

  it('reads nothing, without throwing, from a template liquid cannot parse', () => {
    expect([...readColumnReferencesByQuery('{% for r in rows %}{{ r.a.value }}')]).toEqual([]);
    expect([...readColumnReferencesByQuery('{% unknown_tag %}')]).toEqual([]);
  });

  it('reads a loop written inside a liquid block', () => {
    const template = '{% liquid\n  for h in queries[1].rows\n    echo h.host.value\n  endfor\n%}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([[1, ['host']]]);
  });

  it('is not confused by tag delimiters inside a string', () => {
    const template =
      '{% for r in rows %}{{ r.host.value | append: "%}" }}{% endfor %}{{ queries[1].max.bytes }}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([
      [0, ['host']],
      [1, ['bytes']],
    ]);
  });

  it('does not take a key held in a variable for a column', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% for row in rows %}{% for c in cols %}{{ row[c].value }}{{ max[c] }}{% endfor %}{% endfor %}'
      ),
    ]).toEqual([[0, []]]);
  });

  it('reads a numeric key as a column, since a row is keyed by column name and not by position', () => {
    const references = readColumnReferencesByQuery(
      '{% for r in rows %}{{ r[0].value }}{% endfor %}{{ rows[0].host.value }}{{ max[1] }}'
    );
    expect([...(references.get(0) ?? [])].sort()).toEqual(['0', '1', 'host']);
  });

  it('does not take a loop over the cells of one row for a loop over rows', () => {
    const references = readColumnReferencesByQuery(
      '{% for pair in rows[0] %}{{ pair[0] }}: {{ pair[1].value }}{% endfor %}'
    );
    expect(references.get(0)).toEqual([]);
  });

  it('does not read a query whose position is not a whole number', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{{ queries[1.5].rows[0].host }}{% for r in queries[2.5].rows %}{{ r.x.value }}{% endfor %}'
      ),
    ]).toEqual([]);
  });

  it('does not take the counter of a range for a row of the query in its bounds', () => {
    const references = readColumnReferencesByQuery(
      '{% for i in (1..queries[1].rows.size) %}{{ i.x }}{{ rows[0].host.value }}{% endfor %}'
    );
    expect(references.get(0)).toEqual(['host']);
    expect(references.get(1)).toEqual([]);
  });

  it('does not read a query chosen by a variable', () => {
    expect([...readColumnReferencesByQuery('{{ queries[i].rows[0].host }}')]).toEqual([]);
  });

  it('ignores comments, raw blocks and text in string literals', () => {
    const template =
      '{% comment %}{{ queries[2].rows[0].gone }}{% endcomment %}' +
      '{% raw %}{{ rows[0].literal }}{% endraw %}' +
      '{% if kind == "queries[3].rows" %}{{ rows[0].real.value }}{% endif %}';
    expect([...readColumnReferencesByQuery(template)]).toEqual([[0, ['real']]]);
  });

  it('does not take a loop over something else for a row', () => {
    expect([
      ...readColumnReferencesByQuery(
        '{% for i in (1..3) %}{{ i.host }}{% endfor %}{{ rows[0].a.value }}'
      ),
    ]).toEqual([[0, ['a']]]);
  });

  const withColumns = (columnsByQuery: Record<string, string[]>) =>
    createTemplateColumnsEvaluator({
      runQuery: jest.fn().mockImplementation(async (query: string) => ({
        columns: (columnsByQuery[query] ?? []).map((name) => ({ name, type: 'long' })),
      })),
    });
  const panel = {
    esqls: ['FROM kpis', 'FROM hosts'],
    template:
      '{% for r in rows %}{{ r.total.value }}{% endfor %}{% for h in queries[1].rows %}{{ h.host.value }}{% endfor %}',
  };

  it('passes when each query returns the columns read from it', async () => {
    const evaluator = withColumns({ 'FROM kpis': ['total'], 'FROM hosts': ['host'] });
    expect((await run(evaluator, outputWith(panel))).score).toBe(1);
  });

  it('fails a column read from the wrong query', async () => {
    const evaluator = withColumns({ 'FROM kpis': ['total', 'host'], 'FROM hosts': ['count'] });
    const result = await run(evaluator, outputWith(panel));
    expect(result).toMatchObject({ score: 0.5, label: 'unbound-columns' });
    expect(result.explanation).toContain('host (query 1)');
  });

  it('fails a template that reads a query the panel does not have', async () => {
    const evaluator = withColumns({ 'FROM kpis': ['total'] });
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM kpis'],
        template: '{% for r in rows %}{{ r.total.value }}{% endfor %}{{ queries[1].rows.size }}',
      })
    );
    expect(result).toMatchObject({ score: 0.5, label: 'unbound-columns' });
    expect(result.explanation).toContain('queries[1]');
  });

  it('does not count the columns of a query the panel does not have', async () => {
    const evaluator = withColumns({ 'FROM kpis': ['total'] });
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM kpis'],
        template:
          '{{ rows[0].total.value }}{% for r in queries[1].rows %}{{ r.a.value }}{{ r.b.value }}{% endfor %}',
      })
    );
    expect(result.score).toBe(0.5);
  });

  it('skips a static panel, which is shown as written and never rendered with Liquid', async () => {
    for (const template of [
      '<code>{{ rows.size }}</code>',
      '<p>{{ queries[1].rows.size }}</p>',
      '{% assign max = 5 %}{{ max }}',
    ]) {
      expect((await run(withColumns({}), outputWith({ template }))).score).toBeNull();
    }
  });

  it('reports a second query that did not run', async () => {
    const evaluator = createTemplateColumnsEvaluator({
      runQuery: jest.fn().mockImplementation(async (query: string) => {
        if (query === 'FROM hosts') {
          throw new Error('boom');
        }
        return { columns: [{ name: 'total', type: 'long' }] };
      }),
    });
    expect(await run(evaluator, outputWith(panel))).toMatchObject({
      score: 0,
      label: 'query-failed',
    });
  });
});

describe('Custom Content Queries Used', () => {
  const evaluator = createQueriesUsedEvaluator();

  it('passes when the template reads every query', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM a', 'FROM b'],
        template: '{{ rows.size }}{{ queries[1].rows.size }}',
      })
    );
    expect(result.score).toBe(1);
  });

  it('fails a query the template never reads', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM a', 'FROM b', 'FROM c'],
        template: '{% for r in rows %}{{ r.x.value }}{% endfor %}{{ queries[2].rows.size }}',
      })
    );
    expect(result).toMatchObject({ label: 'unused-queries', metadata: { unused: [1] } });
    expect(result.score).toBeCloseTo(2 / 3);
  });

  it('checks a panel with one query too, so dropping its only live section fails', async () => {
    expect(
      (await run(evaluator, outputWith({ esql: 'FROM a', template: '{{ rows.size }}' }))).score
    ).toBe(1);
    expect(
      await run(evaluator, outputWith({ esql: 'FROM a', template: '<p>Hosts</p>' }))
    ).toMatchObject({ score: 0, label: 'unused-queries' });
  });

  it('skips a panel with no query', async () => {
    expect((await run(evaluator, outputWith({ template: '<p/>' }))).score).toBeNull();
  });
});

describe('Custom Content Loading States', () => {
  const evaluator = createLoadingStatesEvaluator();

  it('passes when every later query the template reads has a loading state', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM a', 'FROM b', 'FROM c'],
        template:
          '{{ rows.size }}' +
          '{% if queries[1].loading %}…{% else %}{% for r in queries[1].rows %}{{ r.x.value }}{% endfor %}{% endif %}' +
          '{% if queries[2].loading %}…{% else %}{{ queries[2].rows.size }}{% endif %}',
      })
    );
    expect(result).toMatchObject({ score: 1, label: 'all-gated' });
  });

  it('fails a later query read without a loading state', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM a', 'FROM b', 'FROM c'],
        template:
          '{% if queries[1].loading %}…{% else %}{{ queries[1].rows.size }}{% endif %}' +
          '{{ queries[2].rows.size }}',
      })
    );
    expect(result).toMatchObject({ label: 'no-loading-state', metadata: { missing: [2] } });
    expect(result.score).toBeCloseTo(1 / 2);
  });

  // The renderer cannot tell which section a computed index belongs to, so it renders once.
  it('fails a template that also reads a query by a computed index', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM a', 'FROM b', 'FROM c'],
        template:
          '{% if queries[1].loading %}…{% else %}{{ queries[1].rows.size }}{% endif %}' +
          '{% for i in (1..2) %}{{ queries[i].rows.size }}{% endfor %}',
      })
    );
    expect(result).toMatchObject({ score: 0, label: 'computed-index' });
  });

  it.each([
    ['one query', { esql: 'FROM a', template: '{{ rows.size }}' }],
    ['no template', { esqls: ['FROM a', 'FROM b'] }],
    [
      'a template that reads only the first query',
      { esqls: ['FROM a', 'FROM b'], template: '{{ rows.size }}' },
    ],
  ])('skips a panel with %s', async (_, panel) => {
    expect((await run(evaluator, outputWith(panel))).score).toBeNull();
  });
});

describe('Custom Content Query Count', () => {
  const evaluator = createQueryCountEvaluator();
  const two = outputWith({ esqls: ['FROM a', 'FROM b'] });

  it('skips an example that declares no count', async () => {
    expect((await run(evaluator, two)).score).toBeNull();
  });

  it('checks an exact count', async () => {
    expect((await run(evaluator, two, { data: 'query', queryCount: 2 })).score).toBe(1);
    expect(await run(evaluator, two, { data: 'query', queryCount: 1 })).toMatchObject({
      score: 0,
      label: 'too-many-queries',
    });
    expect(await run(evaluator, two, { data: 'query', queryCount: 3 })).toMatchObject({
      score: 0,
      label: 'too-few-queries',
    });
  });

  it('checks a lower bound', async () => {
    expect((await run(evaluator, two, { data: 'query', queryCount: { min: 2 } })).score).toBe(1);
    expect(await run(evaluator, two, { data: 'query', queryCount: { min: 3 } })).toMatchObject({
      score: 0,
      label: 'too-few-queries',
    });
  });

  it('counts a single stored query and a static panel', async () => {
    expect(
      (await run(evaluator, outputWith({ esql: 'FROM a' }), { data: 'query', queryCount: 1 })).score
    ).toBe(1);
    expect(
      (await run(evaluator, outputWith({ template: '<p/>' }), { data: 'static', queryCount: 0 }))
        .score
    ).toBe(1);
  });

  it('does not count a blank query', async () => {
    expect(
      await run(evaluator, outputWith({ esqls: ['FROM a', '  '] }), {
        data: 'query',
        queryCount: 2,
      })
    ).toMatchObject({ score: 0, label: 'too-few-queries' });
  });

  it('fails when there is no panel', async () => {
    expect(
      await run(evaluator, outputWith(undefined), { data: 'query', queryCount: 2 })
    ).toMatchObject({ score: 0, label: 'no-panel' });
  });
});

describe('Custom Content Query Grouping', () => {
  const evaluator = createQueryGroupingEvaluator();
  const expected = { data: 'query' as const, groupsBy: ['host', 'response'] };

  it('reads what each STATS groups by, aliases included', () => {
    expect(
      readGroupings('FROM l | STATS c = COUNT(*) BY status = response.keyword, host | LIMIT 5')
    ).toEqual(['status = response.keyword', 'host']);
    expect(readGroupings('FROM l | STATS COUNT(*) | WHERE response >= 500')).toEqual([]);
  });

  it('skips an example that declares no grouping', async () => {
    expect((await run(evaluator, outputWith({ esql: QUERY }))).score).toBeNull();
  });

  it('accepts groupings spread over the queries, aliased or not', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: [
          'FROM l | STATS c = COUNT(*) BY host | LIMIT 5',
          'FROM l | STATS c = COUNT(*) BY status = response.keyword | LIMIT 5',
        ],
      }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('does not take a filter on the field for a grouping', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: [
          'FROM l | STATS errors = COUNT(*) WHERE response >= 500',
          'FROM l | STATS c = COUNT(*) BY host | LIMIT 5',
        ],
      }),
      expected
    );
    expect(result).toMatchObject({ score: 0.5, label: 'missing-grouping' });
  });

  it('fails a panel that repeats one grouping', async () => {
    const hosts = 'FROM l | STATS c = COUNT(*) BY host | LIMIT 5';
    expect((await run(evaluator, outputWith({ esqls: [hosts, hosts] }), expected)).score).toBe(0.5);
  });

  it('gives no credit to a query that groups by two of the fields', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: [
          'FROM l | STATS c = COUNT(*) BY host.keyword, response.keyword | LIMIT 5',
          'FROM l | STATS c = COUNT(*) BY host | LIMIT 5',
        ],
      }),
      expected
    );
    expect(result).toMatchObject({ score: 0.5, label: 'missing-grouping' });
  });

  it('accepts the queries in any order', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esqls: ['FROM l | STATS c = COUNT(*) BY response', 'FROM l | STATS c = COUNT(*) BY host'],
      }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('does not take a query with parse errors for a grouping', async () => {
    expect(readGroupings('FROM l | STATS c = COUNT(*) BY host | WHERE')).toEqual([]);
    const result = await run(
      evaluator,
      outputWith({
        esqls: [
          'FROM l | STATS c = COUNT(*) BY host | WHERE',
          'FROM l | STATS c = COUNT(*) BY response',
        ],
      }),
      expected
    );
    expect(result.score).toBe(0.5);
  });

  it('ignores a query that does not parse', async () => {
    const result = await run(
      evaluator,
      outputWith({ esqls: ['FROM l | STATS BY BY', 'FROM l | STATS c = COUNT(*) BY host'] }),
      { data: 'query', groupsBy: ['host'] }
    );
    expect(result.score).toBe(1);
  });
});

describe('Custom Content Edit', () => {
  const evaluator = createEditEvaluator();
  const before = { esql: QUERY, template: '<p>old</p>' };

  const editOutput = (
    after: StoredCustomContent | undefined,
    {
      baselineContent = before,
      baselineVersions = 1,
      baselineAttachmentId = 'att-1',
      versions = 2,
      ...overrides
    }: Partial<CustomContentTaskOutput> & {
      baselineContent?: StoredCustomContent;
      baselineVersions?: number;
      baselineAttachmentId?: string;
      versions?: number;
    } = {}
  ) =>
    outputWith(after, {
      versionCount: versions,
      baseline: {
        attachmentId: baselineAttachmentId,
        content: baselineContent,
        versionCount: baselineVersions,
      },
      ...overrides,
    });

  const style = { data: 'query' as const, edit: 'style' as const };
  const data = { data: 'query' as const, edit: 'data' as const };

  it('skips examples that are not edits', async () => {
    expect((await run(evaluator, outputWith(before))).score).toBeNull();
  });

  it('fails when the follow-up did not store a new version', async () => {
    const result = await run(evaluator, editOutput(before, { versions: 1 }), style);
    expect(result).toMatchObject({ score: 0, label: 'not-stored-as-edit' });
  });

  it('does not count versions written while creating the panel as the edit', async () => {
    const result = await run(
      evaluator,
      editOutput({ esql: QUERY, template: '<p>new</p>' }, { baselineVersions: 2, versions: 2 }),
      style
    );
    expect(result).toMatchObject({ score: 0, label: 'not-stored-as-edit' });
  });

  it('fails when there is no panel from the first turn', async () => {
    const result = await run(
      evaluator,
      outputWith(before, { versionCount: 2, baseline: { versionCount: 0 } }),
      style
    );
    expect(result).toMatchObject({ score: 0, label: 'not-stored-as-edit' });
  });

  it('fails when the follow-up created a new panel instead of editing the first', async () => {
    const result = await run(
      evaluator,
      editOutput(
        { esql: QUERY, template: '<p>new</p>' },
        { baselineAttachmentId: 'att-0', versions: 2 }
      ),
      style
    );
    expect(result).toMatchObject({ score: 0, label: 'new-panel-instead-of-edit' });
  });

  it('fails when the follow-up added a second panel to the same dashboard', async () => {
    const result = await run(
      evaluator,
      outputWith(
        { esql: 'FROM other', template: '<p>new</p>' },
        {
          attachmentId: 'dash-1',
          panelId: 'panel-2',
          versionCount: 2,
          baseline: {
            attachmentId: 'dash-1',
            panelId: 'panel-1',
            content: before,
            versionCount: 1,
          },
        }
      ),
      data
    );
    expect(result).toMatchObject({ score: 0, label: 'new-panel-instead-of-edit' });
  });

  it('passes an edit of the same panel inside a dashboard', async () => {
    const result = await run(
      evaluator,
      outputWith(
        { esql: `${QUERY} | KEEP host`, template: '<p>new</p>' },
        {
          attachmentId: 'dash-1',
          panelId: 'panel-1',
          versionCount: 2,
          baseline: {
            attachmentId: 'dash-1',
            panelId: 'panel-1',
            content: before,
            versionCount: 1,
          },
        }
      ),
      data
    );
    expect(result.score).toBe(1);
  });

  it('fails a follow-up that made no tool call, even when the stored panel has several versions', async () => {
    const result = await run(
      evaluator,
      editOutput(before, { versions: 3, followUpToolIds: [] }),
      data
    );
    expect(result).toMatchObject({ score: 0, label: 'no-follow-up-tool-call' });
  });

  it('puts what the follow-up passed to the tools in the failure metadata', async () => {
    const result = await run(
      evaluator,
      editOutput(before, {
        followUpToolIds: ['platform.dashboard.generate_dashboard'],
        followUpToolArgs: ['generate_dashboard panel p1: dataQueries=unset'],
      }),
      data
    );
    expect(result.metadata).toMatchObject({
      followUpToolArgs: ['generate_dashboard panel p1: dataQueries=unset'],
    });
  });

  it('judges the edit itself when the follow-up called a tool', async () => {
    const result = await run(
      evaluator,
      editOutput(before, { followUpToolIds: ['platform.dashboard.generate_dashboard'] }),
      data
    );
    expect(result).toMatchObject({ score: 0, label: 'data-edit-failed' });
  });

  it('passes a style edit that changes the template and keeps the query', async () => {
    const result = await run(evaluator, editOutput({ esql: QUERY, template: '<p>new</p>' }), style);
    expect(result.score).toBe(1);
  });

  it('does not blame a style edit for a query changed while creating the panel', async () => {
    const created = { esql: 'FROM other', template: '<p>old</p>' };
    const result = await run(
      evaluator,
      editOutput({ esql: 'FROM other', template: '<p>new</p>' }, { baselineContent: created }),
      style
    );
    expect(result.score).toBe(1);
  });

  it('fails a style edit that changed the query', async () => {
    const result = await run(
      evaluator,
      editOutput({ esql: 'FROM other', template: '<p>new</p>' }),
      style
    );
    expect(result.score).toBe(0.5);
  });

  it('passes a data edit that changed the query and fails one that did not', async () => {
    const changed = await run(
      evaluator,
      editOutput({ esql: `${QUERY} | KEEP host`, template: '<p>new</p>' }),
      data
    );
    expect(changed.score).toBe(1);

    const unchanged = await run(
      evaluator,
      editOutput({ esql: QUERY, template: '<p>new</p>' }),
      data
    );
    expect(unchanged).toMatchObject({ score: 0, label: 'data-edit-failed' });
  });

  describe('with several queries', () => {
    const HOSTS = 'FROM logs | STATS c = COUNT(*) BY host | LIMIT 5';
    const multi = { esqls: [QUERY, HOSTS], template: '<p>old</p>' };
    const multiOutput = (after: StoredCustomContent) =>
      editOutput(after, { baselineContent: multi });

    it('fails a style edit that changed only the second query', async () => {
      const result = await run(
        evaluator,
        multiOutput({ esqls: [QUERY, 'FROM logs | LIMIT 3'], template: '<p>new</p>' }),
        style
      );
      expect(result).toMatchObject({ label: 'style-edit-failed' });
      expect(result.score).toBe(0.5);
    });

    it('fails a style edit that dropped a query', async () => {
      const result = await run(
        evaluator,
        multiOutput({ esqls: [QUERY], template: '<p>new</p>' }),
        style
      );
      expect(result.score).toBe(0.5);
    });

    it('passes a style edit that kept every query', async () => {
      const result = await run(
        evaluator,
        multiOutput({ esqls: [QUERY, HOSTS], template: '<p>new</p>' }),
        style
      );
      expect(result.score).toBe(1);
    });

    it('treats a query added by a data edit as a change', async () => {
      const result = await run(
        evaluator,
        multiOutput({ esqls: [QUERY, HOSTS, 'FROM logs | LIMIT 3'], template: '<p>new</p>' }),
        { ...data, unchangedQueries: [0, 1] }
      );
      expect(result.score).toBe(1);
    });

    it('fails a data edit that touched a query it had to keep', async () => {
      const result = await run(
        evaluator,
        multiOutput({
          esqls: [`${QUERY} | KEEP host`, 'FROM logs | LIMIT 8'],
          template: '<p>new</p>',
        }),
        { ...data, unchangedQueries: [0] }
      );
      expect(result).toMatchObject({ score: 0, label: 'data-edit-touched-other-queries' });
      expect(result.metadata).toMatchObject({ touched: [{ from: 0, to: 0 }] });
    });

    it('checks a kept query at the position it moved to', async () => {
      const moved = { ...data, movedQueries: [{ from: 1, to: 0 }] };

      const kept = await run(
        evaluator,
        multiOutput({ esqls: [HOSTS], template: '<p>new</p>' }),
        moved
      );
      expect(kept.score).toBe(1);

      const regenerated = await run(
        evaluator,
        multiOutput({
          esqls: ['FROM logs | STATS c = COUNT(*) BY host.keyword | LIMIT 5'],
          template: '<p>new</p>',
        }),
        moved
      );
      expect(regenerated).toMatchObject({ score: 0, label: 'data-edit-touched-other-queries' });
      expect(regenerated.explanation).toContain('1 (now 0)');
    });

    it('passes a data edit that changed one query and kept the other', async () => {
      const result = await run(
        evaluator,
        multiOutput({ esqls: [QUERY, 'FROM logs | LIMIT 8'], template: '<p>new</p>' }),
        { ...data, unchangedQueries: [0] }
      );
      expect(result.score).toBe(1);
    });
  });
});

describe('Custom Content Data Edit Applied', () => {
  const columnsByQuery: Record<string, string[]> = {
    'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes) BY host': [
      'requests',
      'avg_bytes',
      'host',
    ],
    'FROM logs | STATS total = COUNT(*)': ['total'],
    'FROM logs | STATS AVG(bytes) BY host': ['AVG(bytes)', 'host'],
    'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes) BY host | KEEP host, requests': [
      'host',
      'requests',
    ],
    'FROM logs | STATS `Avg Bytes` = AVG( `bytes` ) BY host': ['Avg Bytes', 'host'],
  };
  const runQuery = jest.fn(async (query: string) => {
    if (!(query in columnsByQuery)) throw new Error('unknown query');
    return { columns: columnsByQuery[query].map((name) => ({ name, type: 'long' })), values: [] };
  });
  const evaluator = createDataEditAppliedEvaluator({ runQuery: runQuery as never });
  const gold = { data: 'query' as const, edit: 'data' as const, addsMeasure: 'AVG(bytes)' };
  const AFTER = 'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes) BY host';
  const inLoop = (body: string) => `{% for row in rows %}${body}{% endfor %}`;
  const after = (template: string, esql = AFTER) =>
    outputWith({ esql, template: template.includes('{% for') ? template : inLoop(template) });

  it('finds the column of a measure however the query spells it', () => {
    const find = (query: string, measure: string) =>
      findMeasureColumns(query, measure, columnsByQuery[query] ?? []);
    expect(find(AFTER, 'AVG(bytes)')).toEqual({ computed: true, returned: ['avg_bytes'] });
    expect(find('FROM logs | STATS `Avg Bytes` = AVG( `bytes` ) BY host', 'AVG(bytes)')).toEqual({
      computed: true,
      returned: ['Avg Bytes'],
    });
    expect(find('FROM logs | STATS total = COUNT(*)', 'COUNT(')).toEqual({
      computed: true,
      returned: ['total'],
    });
    expect(find(AFTER, 'MAX(bytes)')).toEqual({ computed: false, returned: [] });
  });

  it('finds a measure that has no name, by the expression the column is called', () => {
    expect(
      findMeasureColumns('FROM logs | STATS AVG(bytes) BY host', 'AVG(bytes)', [
        'AVG(bytes)',
        'host',
      ])
    ).toEqual({ computed: true, returned: ['AVG(bytes)'] });
    expect(
      findMeasureColumns('FROM logs | STATS AVG(bytes) BY host | KEEP host', 'AVG(bytes)', ['host'])
    ).toEqual({ computed: true, returned: [] });
  });

  it('skips examples that are not a data edit that names a measure', async () => {
    expect((await run(evaluator, after('<p/>'), { data: 'query', edit: 'data' })).score).toBeNull();
    expect(
      (await run(evaluator, after('<p/>'), { ...gold, edit: 'style' as const })).score
    ).toBeNull();
  });

  it('passes when the template shows the added measure', async () => {
    const result = await run(evaluator, after('<b>{{ row["avg_bytes"].value }}</b>'), gold);
    expect(result).toMatchObject({ score: 1, label: 'new-measure-shown' });
  });

  it('passes when the template reads the measure with dot access', async () => {
    const result = await run(evaluator, after('<b>{{ row.avg_bytes.value }}</b>'), gold);
    expect(result.score).toBe(1);
  });

  it('fails when the template still shows only the measure the query already had', async () => {
    const result = await run(evaluator, after('<b>{{ row["requests"].value }}</b>'), gold);
    expect(result).toMatchObject({ score: 0, label: 'new-measure-not-shown' });
  });

  it('is not fooled by a cell property named like the measure', async () => {
    const query = 'FROM logs | STATS requests = COUNT(*), value = AVG(bytes) BY host';
    columnsByQuery[query] = ['requests', 'value', 'host'];
    const result = await run(
      evaluator,
      after('{% for row in rows %}{{ row.requests.value }}{% endfor %}', query),
      gold
    );
    expect(result).toMatchObject({ score: 0, label: 'new-measure-not-shown' });
  });

  it('is not fooled by a column the edit renamed', async () => {
    const result = await run(
      evaluator,
      after('<b>{{ row["requests"].value }} {{ row["host"].value }}</b>'),
      gold
    );
    expect(result.score).toBe(0);
  });

  it('finds a measure whose name has spaces and backticks', async () => {
    const query = 'FROM logs | STATS `Avg Bytes` = AVG( `bytes` ) BY host';
    expect((await run(evaluator, after('{{ row["Avg Bytes"].value }}', query), gold)).score).toBe(
      1
    );
    expect((await run(evaluator, after('{{ row["host"].value }}', query), gold)).score).toBe(0);
  });

  it('works on a panel that was static before the edit', async () => {
    const result = await run(
      evaluator,
      after('<b>{{ row["total"].value }}</b>', 'FROM logs | STATS total = COUNT(*)'),
      { data: 'query', edit: 'data', addsMeasure: 'COUNT(' }
    );
    expect(result.score).toBe(1);
  });

  it('passes a measure the query does not name, when the template reads it by its expression', async () => {
    const result = await run(
      evaluator,
      after('{{ row["AVG(bytes)"].value }}', 'FROM logs | STATS AVG(bytes) BY host'),
      gold
    );
    expect(result).toMatchObject({ score: 1, label: 'new-measure-shown' });
  });

  it('fails when the query never computes the measure', async () => {
    const result = await run(evaluator, after('<p/>', 'FROM logs | STATS total = COUNT(*)'), gold);
    expect(result).toMatchObject({ score: 0, label: 'measure-not-in-query' });
  });

  it('fails when the query computes the measure and then drops it', async () => {
    const result = await run(
      evaluator,
      after(
        '<b>{{ row["requests"].value }}</b>',
        'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes) BY host | KEEP host, requests'
      ),
      gold
    );
    expect(result).toMatchObject({ score: 0, label: 'measure-not-returned' });
  });

  it('skips when the query does not run', async () => {
    expect((await run(evaluator, after('<p/>', 'FROM nowhere'), gold)).score).toBeNull();
  });

  it('does not credit a measure that was already in a query the edit left alone', async () => {
    const hosts = 'FROM logs | STATS requests = COUNT(*) BY host';
    const kpis = 'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes)';
    columnsByQuery[hosts] = ['requests', 'host'];
    columnsByQuery[kpis] = ['requests', 'avg_bytes'];
    const result = await run(
      evaluator,
      outputWith(
        {
          esqls: [kpis, hosts],
          template: '{{ rows[0].avg_bytes.value }}{{ queries[1].rows[0].requests.value }}',
        },
        {
          baseline: {
            attachmentId: 'att-1',
            content: { esqls: [kpis, 'FROM logs'] },
            versionCount: 1,
          },
        }
      ),
      gold
    );
    expect(result).toMatchObject({ score: 0, label: 'measure-not-in-query' });
  });

  it('finds the measure added to the second query and the template reading it there', async () => {
    const hosts = 'FROM logs | STATS requests = COUNT(*), avg_bytes = AVG(bytes) BY host';
    const second = (template: string) =>
      outputWith({ esqls: ['FROM logs | STATS total = COUNT(*)', hosts], template });
    expect(
      (
        await run(
          evaluator,
          second(
            '{{ rows[0].total.value }}{% for h in queries[1].rows %}{{ h.avg_bytes.value }}{% endfor %}'
          ),
          gold
        )
      ).score
    ).toBe(1);
    expect(
      await run(
        evaluator,
        second(
          '{{ rows[0].total.value }}{% for h in queries[1].rows %}{{ h.requests.value }}{% endfor %}'
        ),
        gold
      )
    ).toMatchObject({ score: 0, label: 'new-measure-not-shown' });
  });
});

describe('Custom Content Style Edit', () => {
  const judge = { evaluate: jest.fn(), kind: 'LLM' as const, direction: 'maximize' as const };
  const criteria = jest.fn(() => judge as never);
  const evaluator = createStyleEditJudge({ criteria });
  const styleGold = { data: 'query' as const, edit: 'style' as const };
  const withTemplates = outputWith(
    { esql: QUERY, template: '<b class="blue">x</b>' },
    {
      baseline: {
        attachmentId: 'att-1',
        content: { esql: QUERY, template: '<b>x</b>' },
        versionCount: 1,
      },
    }
  );

  beforeEach(() => judge.evaluate.mockReset());

  it('gives the judge the instruction and both templates, and returns its verdict', async () => {
    judge.evaluate.mockResolvedValue({ score: 1, explanation: 'ok' });

    const result = await evaluator.evaluate({
      input: { question: 'q', followUp: 'Make the badges blue.' },
      output: withTemplates,
      expected: styleGold,
      metadata: {},
    });

    expect(result.score).toBe(1);
    expect(judge.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({
        input: { instruction: 'Make the badges blue.' },
        output: { templateBefore: '<b>x</b>', templateAfter: '<b class="blue">x</b>' },
      })
    );
  });

  it('skips data edits, single-turn examples and runs without a template to compare', async () => {
    const skip = async (
      input: { question: string; followUp?: string },
      output = withTemplates,
      expected: typeof styleGold | { data: 'query'; edit: 'data' } = styleGold
    ) => (await evaluator.evaluate({ input, output, expected, metadata: {} })).score;

    expect(
      await skip({ question: 'q', followUp: 'x' }, withTemplates, { data: 'query', edit: 'data' })
    ).toBeNull();
    expect(await skip({ question: 'q' })).toBeNull();
    expect(await skip({ question: 'q', followUp: 'x' }, outputWith(undefined))).toBeNull();
    expect(judge.evaluate).not.toHaveBeenCalled();
  });
});

describe('Custom Content Click To Filter', () => {
  const expected: CustomContentDatasetExample['output'] = { data: 'query', filtersOn: ['host'] };
  const PLAIN_QUERY = 'FROM logs | STATS requests = COUNT(*) BY host.keyword | SORT requests DESC';
  const HOSTS = {
    columns: [
      { name: 'host.keyword', type: 'keyword' },
      { name: 'requests', type: 'long' },
    ],
    values: [
      ['artifacts.elastic.co', 9000],
      ['www.elastic.co', 7000],
    ],
  };
  const withRows = (result: {
    columns: Array<{ name: string; type: string }>;
    values: unknown[][];
  }) => createClickToFilterEvaluator({ runQuery: jest.fn().mockResolvedValue(result) });
  const evaluator = withRows(HOSTS);
  const button = (attributes: string, text = '{{ r["host.keyword"].value }}') =>
    `{% for r in rows %}<button ${attributes}>${text}</button>{% endfor %}`;
  const WORKING = button(
    'data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}"'
  );

  it('passes a button that filters on a plain grouping column, with the value read from the row', async () => {
    const result = await run(
      evaluator,
      outputWith({ esql: PLAIN_QUERY, template: WORKING }),
      expected
    );
    expect(result.score).toBe(1);
    expect(result.label).toBe('click-to-filter-works');
  });

  it('accepts the field itself as the column, and a filter after the value', async () => {
    const result = await run(
      withRows({
        columns: [{ name: 'host', type: 'keyword' }],
        values: [['artifacts.elastic.co']],
      }),
      outputWith({
        esql: 'FROM logs | STATS requests = COUNT(*) BY host',
        template: button(
          'data-cc-action="filter" data-cc-field="host" data-cc-value="{{ r["host"].value | upcase | downcase }}"',
          '{{ r["host"].value }}'
        ),
      }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('fills max and pct as the panel does, so buttons behind a condition on them count', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: `{% if max["requests"] > 0 %}${button(
          'data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}" style="width: {{ r["requests"].pct }}%"'
        )}{% endif %}`,
      }),
      expected
    );
    expect(result.score).toBe(1);
    expect(result.metadata?.buttons).toHaveLength(2);
  });

  it('matches a value that the template escapes, as the browser reads it', async () => {
    const result = await run(
      withRows({ columns: HOSTS.columns, values: [['a "b" <c> & d', 1]] }),
      outputWith({ esql: PLAIN_QUERY, template: WORKING }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it.each([
    [
      'a readable name',
      'FROM logs | STATS `Request Count` = COUNT(*) BY `Host Name` = host.keyword',
      'Host Name',
    ],
    [
      'the name of its parent field',
      'FROM logs | STATS requests = COUNT(*) BY host = host.keyword',
      'host',
    ],
    [
      'a RENAME',
      'FROM logs | STATS requests = COUNT(*) BY host.keyword | RENAME host.keyword AS server',
      'server',
    ],
  ])(
    'passes a button on a column renamed to %s, which filters on the field',
    async (_, esql, column) => {
      const result = await run(
        withRows({
          columns: [{ name: column, type: 'keyword' }],
          values: [['artifacts.elastic.co'], ['www.elastic.co']],
        }),
        outputWith({
          esql,
          template: button(
            `data-cc-action="filter" data-cc-field="${column}" data-cc-value="{{ r["${column}"].value }}"`,
            `{{ r["${column}"].value }}`
          ),
        }),
        expected
      );
      expect(result.score).toBe(1);
    }
  );

  it('passes a button on a column computed under the name of the field, which the panel filters on the field', async () => {
    const result = await run(
      withRows({
        columns: [{ name: 'host', type: 'keyword' }],
        values: [['artifacts.elastic.co'], ['www.elastic.co']],
      }),
      outputWith({
        esql: 'FROM logs | EVAL host = TO_LOWER(host.keyword) | STATS requests = COUNT(*) BY host',
        template: button(
          'data-cc-action="filter" data-cc-field="host" data-cc-value="{{ r["host"].value }}"',
          '{{ r["host"].value }}'
        ),
      }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('fails a measure named after the field: its buttons carry results, not values of the field', async () => {
    const result = await run(
      withRows({
        columns: [
          { name: 'host', type: 'long' },
          { name: 'response.keyword', type: 'keyword' },
        ],
        values: [
          [9000, '200'],
          [7000, '404'],
        ],
      }),
      outputWith({
        esql: 'FROM logs | STATS host = COUNT(*) BY response.keyword',
        template: button(
          'data-cc-action="filter" data-cc-field="host" data-cc-value="{{ r["host"].value }}"',
          '{{ r["host"].value }}'
        ),
      }),
      expected
    );
    expect(result.score).toBeCloseTo(2 / 3);
    expect(result.explanation).toBe('host holds a measure, not values of the host field.');
  });

  it('fails a button on a column that no query returns, even when it names the field', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          'data-cc-action="filter" data-cc-field="host" data-cc-value="{{ r["host.keyword"].value }}"'
        ),
      }),
      expected
    );
    expect(result.score).toBeCloseTo(1 / 3);
    expect(result.explanation).toContain('host is not a column that the queries return.');
  });

  describe('a column that the query computes', () => {
    const SIZES_QUERY =
      'FROM logs | EVAL size = CASE(bytes < 2000, "small", "large") | STATS requests = COUNT(*) BY size';
    const sizes = withRows({
      columns: [
        { name: 'size', type: 'keyword' },
        { name: 'requests', type: 'long' },
      ],
      values: [
        ['small', 5],
        ['large', 3],
      ],
    });
    const onComputed: CustomContentDatasetExample['output'] = {
      data: 'query',
      filtersOnComputed: true,
    };
    const onColumn = (column: string, value = `{{ r["${column}"].value }}`) =>
      outputWith({
        esql: SIZES_QUERY,
        template: button(
          `data-cc-action="filter" data-cc-field="${column}" data-cc-value="${value}"`,
          `{{ r["${column}"].value }}`
        ),
      });

    it('passes a button on it, with the values read from the rows', async () => {
      const result = await run(sizes, onColumn('size'), onComputed);
      expect(result.score).toBe(1);
    });

    it('fails a button on a measure, which is not something to filter by', async () => {
      const result = await run(sizes, onColumn('requests'), onComputed);
      expect(result.score).toBe(0);
      expect(result.explanation).toBe(
        'No filter button is on a column that the query computes (found: requests (measure)).'
      );
    });

    it('fails a button on a field', async () => {
      const result = await run(
        evaluator,
        outputWith({ esql: PLAIN_QUERY, template: WORKING }),
        onComputed
      );
      expect(result.score).toBe(0);
      expect(result.explanation).toContain('host.keyword (field)');
    });

    it('fails buttons that all carry one typed-in value', async () => {
      const result = await run(sizes, onColumn('size', 'small'), onComputed);
      expect(result.score).toBe(0.5);
    });
  });

  it('names only the missing button when no button is on the field, listing each field once', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          'data-cc-action="filter" data-cc-field="hostname" data-cc-value="{{ r["host.keyword"].value }}"'
        ),
      }),
      expected
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toBe('No filter button names a column of host (found: hostname).');
  });

  it.each([
    ['excludes the value', 'is_not'],
    ['uses an op the panel does not accept', 'contains'],
  ])('fails a button that %s', async (_, op) => {
    const result = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          `data-cc-action="filter" data-cc-op="${op}" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}"`
        ),
      }),
      expected
    );
    expect(result.score).toBe(0);
    expect(result.explanation).toContain('do not filter by their value');
  });

  it('passes a panel with an exclude button next to each filter button', async () => {
    const template =
      '{% for r in rows %}<button data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}">{{ r["host.keyword"].value }}</button>' +
      '<button data-cc-action="filter" data-cc-op="is_not" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}">exclude</button>{% endfor %}';
    const result = await run(evaluator, outputWith({ esql: PLAIN_QUERY, template }), expected);
    expect(result.score).toBe(1);
  });

  it('does not count a missing value as one of the values of the column', async () => {
    const result = await run(
      withRows({
        columns: HOSTS.columns,
        values: [
          ['artifacts.elastic.co', 9],
          [null, 1],
        ],
      }),
      outputWith({ esql: PLAIN_QUERY, template: WORKING }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('ignores a row without a value, whose button the panel ignores too', async () => {
    const result = await run(
      withRows({
        columns: HOSTS.columns,
        values: [
          ['artifacts.elastic.co', 9],
          ['www.elastic.co', 7],
          [null, 1],
        ],
      }),
      outputWith({ esql: PLAIN_QUERY, template: WORKING }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it.each([
    [
      'a div instead of a button',
      '<div data-cc-action="filter" data-cc-field="host.keyword">x</div>',
    ],
    ['a button without the filter action', '<button data-cc-field="host.keyword">x</button>'],
    ['no button at all', '<p>{{ rows.size }}</p>'],
    [
      'a disabled button',
      '<button disabled data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="x">x</button>',
    ],
  ])('scores 0 for %s', async (_, template) => {
    const result = await run(evaluator, outputWith({ esql: PLAIN_QUERY, template }), expected);
    expect(result.score).toBe(0);
    expect(result.label).toBe('no-filter-button');
  });

  it('fails a value that is typed into the template or read from another column', async () => {
    const typed = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          'data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="artifacts.elastic.co"'
        ),
      }),
      expected
    );
    const other = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          'data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["requests"].value }}"'
        ),
      }),
      expected
    );
    expect(other.score).toBeLessThan(1);
    expect(other.explanation).toContain('not read from the rows');
    // The same real value on every button of a column that has several is a typed value.
    expect(typed.score).toBeLessThan(1);
    expect(typed.explanation).toContain('not read from the rows');
  });

  it('does not score how the button is labelled, which Filter Button Label does', async () => {
    const result = await run(
      evaluator,
      outputWith({
        esql: PLAIN_QUERY,
        template: button(
          'data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}"',
          'Filter by {{ r["host.keyword"].value }}'
        ),
      }),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('scores 0 when the agent stored no panel, or the panel cannot be rendered with its data', async () => {
    const none = await run(evaluator, outputWith(undefined), expected);
    const failed = await run(
      createClickToFilterEvaluator({ runQuery: jest.fn().mockRejectedValue(new Error('boom')) }),
      outputWith({ esql: PLAIN_QUERY, template: WORKING }),
      expected
    );
    expect(none.label).toBe('no-panel');
    expect(failed.score).toBe(0);
    expect(failed.label).toBe('render-failed');
    expect(failed.explanation).toContain('boom');
  });

  describe('a panel that was not asked for click to filter', () => {
    const notAsked: CustomContentDatasetExample['output'] = { data: 'query', noFilter: true };

    it('passes without an element that acts on a click, and fails with one', async () => {
      const plain = await run(
        evaluator,
        outputWith({ esql: PLAIN_QUERY, template: '<p>{{ rows.size }}</p>' }),
        notAsked
      );
      const added = await run(
        evaluator,
        outputWith({ esql: PLAIN_QUERY, template: WORKING }),
        notAsked
      );
      expect(plain.score).toBe(1);
      expect(added.score).toBe(0);
      expect(added.label).toBe('unrequested-filter');
    });

    it('decides on the template, so a loop of buttons over no rows still counts', async () => {
      const result = await run(
        withRows({ columns: HOSTS.columns, values: [] }),
        outputWith({ esql: PLAIN_QUERY, template: WORKING }),
        notAsked
      );
      expect(result.score).toBe(0);
    });

    it('needs no data, so a template without buttons passes even when its query fails', async () => {
      const result = await run(
        createClickToFilterEvaluator({ runQuery: jest.fn().mockRejectedValue(new Error('boom')) }),
        outputWith({ esql: PLAIN_QUERY, template: '<p>x</p>' }),
        notAsked
      );
      expect(result.score).toBe(1);
    });

    it('is skipped when the agent stored no panel, which Custom Content Data scores', async () => {
      const result = await run(evaluator, outputWith(undefined), notAsked);
      expect(result.score).toBeNull();
    });
  });

  it('is skipped for an example that does not involve click to filter', async () => {
    const result = await run(evaluator, outputWith({ template: WORKING }), { data: 'query' });
    expect(result.score).toBeNull();
  });
});

describe('readFilterButtons', () => {
  it('reads the enabled buttons that declare a filter, with their op and the text they show', () => {
    expect(
      readFilterButtons(
        '<button data-cc-action="filter" data-cc-field="a" data-cc-value="x &amp; y" data-cc-op="is_not" title="t"><svg><title>Filter</title></svg><span>Go</span>  now<style>.b{}</style></button>' +
          '<button disabled data-cc-action="filter" data-cc-field="b">off</button><button class="x">no</button><a data-cc-action="filter">no</a>'
      )
    ).toEqual([{ field: 'a', value: 'x & y', op: 'is_not', text: 'Go now' }]);
  });
});

describe('Custom Content Filter Button Label', () => {
  const expected: CustomContentDatasetExample['output'] = { data: 'query', filtersOn: ['host'] };
  const HOSTS_QUERY = 'FROM logs | STATS requests = COUNT(*) BY host.keyword';
  const evaluatorWith = (hosts: string[]) =>
    createFilterButtonLabelEvaluator({
      runQuery: jest.fn().mockResolvedValue({
        columns: [{ name: 'host.keyword', type: 'keyword' }],
        values: hosts.map((host) => [host]),
      }),
    });
  const panel = (attributes: string, text: string) =>
    outputWith({
      esql: HOSTS_QUERY,
      template: `{% for r in rows %}<button data-cc-action="filter" data-cc-field="host.keyword" data-cc-value="{{ r["host.keyword"].value }}"${attributes}>${text}</button>{% endfor %}`,
    });

  it('passes buttons that show the value, with a title that repeats it for a long one', async () => {
    const result = await run(
      evaluatorWith(['artifacts.elastic.co']),
      panel(' title="{{ r["host.keyword"].value }}"', '{{ r["host.keyword"].value }}'),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('passes a value that starts with filter, which is still the value', async () => {
    const result = await run(
      evaluatorWith(['filter-proxy']),
      panel('', '{{ r["host.keyword"].value }}'),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('ignores text the viewer does not see, such as an SVG title', async () => {
    const result = await run(
      evaluatorWith(['artifacts.elastic.co']),
      panel('', '<svg aria-hidden="true"><title>Filter</title></svg>{{ r["host.keyword"].value }}'),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('removes the value in any case, so an upcased value that contains filter passes', async () => {
    const result = await run(
      evaluatorWith(['Filter-Proxy']),
      panel('', '{{ r["host.keyword"].value | upcase }}'),
      expected
    );
    expect(result.score).toBe(1);
  });

  it('fails buttons whose text describes the action', async () => {
    const result = await run(
      evaluatorWith(['artifacts.elastic.co', 'www.elastic.co']),
      panel('', 'Filter by {{ r["host.keyword"].value }}'),
      expected
    );
    expect(result.score).toBe(0);
    expect(result.label).toBe('describes-action');
    expect(result.explanation).toContain('"Filter by artifacts.elastic.co"');
  });

  it('fails buttons that do not show their own value: empty, a count only, or another value', async () => {
    const evaluator = createFilterButtonLabelEvaluator({
      runQuery: jest.fn().mockResolvedValue({
        columns: [
          { name: 'host.keyword', type: 'keyword' },
          { name: 'requests', type: 'long' },
        ],
        values: [
          ['artifacts.elastic.co', 9000],
          ['www.elastic.co', 7000],
        ],
      }),
    });
    const empty = await run(evaluator, panel('', ''), expected);
    const count = await run(evaluator, panel('', '{{ r["requests"].value }}'), expected);
    const other = await run(evaluator, panel('', 'artifacts.elastic.co'), expected);
    expect(empty.score).toBe(0);
    expect(empty.label).toBe('hides-values');
    expect(count.score).toBe(0);
    expect(count.explanation).toContain('"9000" for artifacts.elastic.co');
    expect(other.score).toBe(0.5);
    expect(other.explanation).toContain('"artifacts.elastic.co" for www.elastic.co');
  });

  it('is skipped when no button filters by a value, or there is no panel: Click To Filter scores that', async () => {
    const evaluator = evaluatorWith(['a']);
    const noButton = await run(
      evaluator,
      outputWith({ esql: HOSTS_QUERY, template: '<p>x</p>' }),
      expected
    );
    const excludeOnly = await run(
      evaluator,
      panel(' data-cc-op="is_not"', 'Hide {{ r["host.keyword"].value }}'),
      expected
    );
    const noPanel = await run(evaluator, outputWith(undefined), expected);
    expect(noButton.score).toBeNull();
    expect(excludeOnly.score).toBeNull();
    expect(noPanel.score).toBeNull();
  });

  it('also scores the buttons of a panel that filters by a computed column', async () => {
    const result = await run(evaluatorWith(['a']), panel('', 'Filter'), {
      data: 'query',
      filtersOnComputed: true,
    });
    expect(result.score).toBe(0);
  });
});
