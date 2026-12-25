/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fillTemplateDatasets, hasLoadingStates } from './fill_template';

const columns = [
  { name: 'host', type: 'keyword' },
  { name: 'count', type: 'long' },
];
const rows: unknown[][] = [
  ['web-1', 100],
  ['web-2', 50],
];

describe('fillTemplateDatasets with one query', () => {
  it('renders column values via bracket notation', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}<p>{{ row["host"].value }}: {{ row["count"].value }}</p>{% endfor %}</body></html>',
      [{ columns, rows }]
    );
    expect(result).toContain('web-1: 100');
    expect(result).toContain('web-2: 50');
  });

  it('computes pct as percentage of column max for numeric columns', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}<div style="width: {{ row["count"].pct }}%"></div>{% endfor %}</body></html>',
      [{ columns, rows }]
    );
    expect(result).toContain('width: 100%');
    expect(result).toContain('width: 50%');
  });

  it('does not set pct for non-numeric columns', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}{{ row["host"].pct }}{% endfor %}</body></html>',
      [{ columns, rows }]
    );
    expect(result).not.toContain('%');
  });

  it('handles an empty rows array without throwing', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% if rows.size == 0 %}<p>No data</p>{% endif %}</body></html>',
      [{ columns, rows: [] }]
    );
    expect(result).toContain('No data');
  });

  it('clamps pct to 0 when the column max is 0', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}{{ row["count"].pct }}{% endfor %}</body></html>',
      [{ columns: [{ name: 'count', type: 'long' }], rows: [[0], [0]] }]
    );
    expect(result).toContain('0');
  });

  it('excludes null cells from the max calculation', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}{{ row["count"].pct }}{% endfor %}</body></html>',
      [{ columns: [{ name: 'count', type: 'long' }], rows: [[null], [50], [100]] }]
    );
    expect(result).toContain('100');
  });

  it('HTML-escapes cell values (outputEscape: escape)', async () => {
    const result = await fillTemplateDatasets(
      '<html><body>{% for row in rows %}{{ row["label"].value }}{% endfor %}</body></html>',
      [{ columns: [{ name: 'label', type: 'keyword' }], rows: [['<script>alert(1)</script>']] }]
    );
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
  });

  it('keeps escaping when a template applies the raw filter', async () => {
    const result = await fillTemplateDatasets(
      '<p data-x="{{ rows[0]["label"].value | raw }}">{{ rows[0]["label"].value | raw }}</p>',
      [{ columns: [{ name: 'label', type: 'keyword' }], rows: [['a" onmouseover="x <b>']] }]
    );
    expect(result).not.toContain('<b>');
    expect(result).not.toContain('" onmouseover');
    expect(result).toContain('&#34;');
  });

  it('rejects when a template exceeds the render limit (DoS guard)', async () => {
    const template = '{% for a in (1..5000) %}{% for b in (1..5000) %}x{% endfor %}{% endfor %}';
    await expect(fillTemplateDatasets(template, [])).rejects.toThrow();
  });

  it('trims leading/trailing whitespace from the template before rendering', async () => {
    const result = await fillTemplateDatasets('  \n<html><body><p>hello</p></body></html>\n  ', [
      { columns, rows },
    ]);
    expect(result).toContain('<p>hello</p>');
  });

  // The engine is fetched over the network now, so a failed load must not be memoized —
  // otherwise one transient failure breaks every later render until a page reload.
  it('retries after a failed engine load instead of caching the failure', async () => {
    jest.resetModules();
    let attempt = 0;
    jest.doMock('@kbn/liquid-engine', () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('chunk load failed');
      }
      return jest.requireActual('@kbn/liquid-engine');
    });

    const { fillTemplateDatasets: fillWithMockedEngine } = await import('./fill_template');

    await expect(fillWithMockedEngine('<p>hi</p>', [])).rejects.toThrow('chunk load failed');
    await expect(fillWithMockedEngine('<p>hi</p>', [])).resolves.toBe('<p>hi</p>');

    jest.dontMock('@kbn/liquid-engine');
  });
});

// Templates have no partials: a tag that would load another template fails to parse.
describe('fillTemplateDatasets with file-loading tags', () => {
  it.each([
    ['include', '{% include some/partial %}'],
    ['include with a quoted path', '{% include "partial.liquid" %}'],
    ['include inside a liquid block', '{% liquid\ninclude some/partial\n%}'],
    ['render', '{% render some/partial %}'],
    ['render with a quoted path', "{% render 'partial.liquid' %}"],
    ['layout', '{% layout layouts/base %}x'],
    ['layout with a quoted path', "{% layout 'layouts/base' %}x"],
    ['block', '{% block x %}y{% endblock %}'],
  ])('rejects the %s tag as a parse error', async (_, template) => {
    await expect(fillTemplateDatasets(template, [{ columns, rows }])).rejects.toThrow(
      /tag ".+" not found/
    );
  });

  it('rejects a tag the templates may not use', async () => {
    await expect(fillTemplateDatasets('{% increment x %}', [])).rejects.toThrow(
      'tag "increment" not found'
    );
  });
});

describe('fillTemplateDatasets', () => {
  const secondColumns = [
    { name: 'service', type: 'keyword' },
    { name: 'errors', type: 'long' },
  ];
  const secondRows: unknown[][] = [
    ['api', 8],
    ['db', 2],
  ];
  const datasets = [
    { columns, rows },
    { columns: secondColumns, rows: secondRows },
  ];

  it('keeps rows and max as the first query', async () => {
    const result = await fillTemplateDatasets(
      '{% for row in rows %}{{ row["host"].value }};{% endfor %}max={{ max["count"] }}',
      datasets
    );
    expect(result).toBe('web-1;web-2;max=100');
  });

  it('exposes every query by position, each with its own rows and pct', async () => {
    const result = await fillTemplateDatasets(
      '{% for row in queries[1].rows %}{{ row["service"].value }}={{ row["errors"].pct }};{% endfor %}max={{ queries[1].max["errors"] }}',
      datasets
    );
    expect(result).toBe('api=100;db=25;max=8');
  });

  it('renders a missing query as empty instead of throwing', async () => {
    const result = await fillTemplateDatasets(
      '{% for row in queries[5].rows %}x{% endfor %}none',
      datasets
    );
    expect(result).toBe('none');
  });

  it('exposes whether each query is still loading', async () => {
    const result = await fillTemplateDatasets(
      '{% if queries[0].loading %}a{% else %}A{% endif %}{% if queries[1].loading %}b{% else %}B{% endif %}',
      [datasets[0], { columns: [], rows: [], loading: true }]
    );
    expect(result).toBe('Ab');
  });
});

describe('hasLoadingStates', () => {
  it.each([
    [
      'every later query it reads has one',
      '{{ rows.size }}{% if queries[1].loading %}…{% else %}{{ queries[1].rows.size }}{% endif %}' +
        '{% if queries[2].loading %}…{% else %}{{ queries[2].max["n"] }}{% endif %}',
    ],
    [
      'the first query, read as queries[0], has none',
      '{{ queries[0].rows.size }}{% if queries[1].loading %}…{% else %}{{ queries[1].rows.size }}{% endif %}',
    ],
    [
      'the index is quoted',
      '{% if queries["1"].loading %}…{% else %}{{ queries["1"].rows.size }}{% endif %}',
    ],
  ])('is true when %s', async (_, template) => {
    expect(await hasLoadingStates(template)).toBe(true);
  });

  it.each([
    [
      'the template reads only the first query',
      '{% for row in rows %}{{ row["n"].value }}{% endfor %}',
    ],
    ['a later query is read with no loading state', '{{ queries[1].rows.size }}'],
    [
      'only the first query has one',
      '{% if queries[0].loading %}…{% endif %}{{ queries[1].rows.size }}',
    ],
    [
      'one later query has one and another does not',
      '{% if queries[1].loading %}…{% else %}{{ queries[1].rows.size }}{% endif %}{{ queries[2].rows.size }}',
    ],
    [
      'a query is read by a computed index',
      '{% if queries[1].loading %}…{% endif %}{% for i in (1..2) %}{{ queries[i].rows.size }}{% endfor %}',
    ],
    ['the template does not parse', '{% if queries[1].loading %}'],
  ])('is false when %s', async (_, template) => {
    expect(await hasLoadingStates(template)).toBe(false);
  });
});

// liquidjs escapes only `{{ }}`. `echo` (also inside a `liquid` block) and `cycle` write a value as
// markup, so the renderer wraps them. Each form is compared with `{{ }}` itself.
describe('fillTemplateDatasets — echo and cycle escape like {{ }}', () => {
  const fill = (template: string, ...values: unknown[]) =>
    fillTemplateDatasets(template, [
      { columns: [{ name: 'label', type: 'keyword' }], rows: values.map((value) => [value]) },
    ]);

  const VALUE = 'rows[0]["label"].value';

  const NASTY_VALUES: Array<[string, unknown]> = [
    ['markup', '<b data-cc-action="filter" data-cc-field="host" data-cc-value="x">z</b>'],
    ['quotes and an ampersand', `a & b "q" 'x' <i>`],
    ['several values', ['<i>', 'ok & ok']],
    ['a number', 5],
    ['null', null],
  ];

  const FORMS: Array<[string, string]> = [
    ['echo', `{% echo ${VALUE} %}`],
    ['echo inside a liquid block', `{% liquid\n echo ${VALUE}\n%}`],
    ['echo with a filter', `{% echo ${VALUE} | upcase %}`],
    ['cycle', `{% cycle ${VALUE}, "b" %}`],
    ['cycle in a group', `{% cycle "g": ${VALUE}, "b" %}`],
  ];

  describe.each(FORMS)('%s', (_, form) => {
    it.each(NASTY_VALUES)('writes %s exactly as {{ }} does', async (__, value) => {
      const asOutput = form.includes('| upcase') ? `{{ ${VALUE} | upcase }}` : `{{ ${VALUE} }}`;

      const written = await fill(`<p>${form}</p>`, value);

      expect(written).toBe(await fill(`<p>${asOutput}</p>`, value));
    });
  });

  it('does not escape twice', async () => {
    expect(await fill(`<p>{% echo ${VALUE} %}</p>`, 'a & b')).toBe('<p>a &amp; b</p>');
  });

  it('still writes a literal as it is', async () => {
    expect(await fill('<p>{% echo "fine" %}</p>', 'x')).toBe('<p>fine</p>');
  });

  it('keeps cycling through its values, for the alternating rows it is used for', async () => {
    const result = await fill(
      '{% for row in rows %}<i class="{% cycle "odd", "even" %}"></i>{% endfor %}',
      'a',
      'b',
      'c',
      'd'
    );
    expect(result).toBe(
      '<i class="odd"></i><i class="even"></i><i class="odd"></i><i class="even"></i>'
    );
  });

  it('keeps the cycles of different groups apart', async () => {
    const result = await fill(
      '{% cycle "a": "x", "y" %}{% cycle "b": "p", "q" %}{% cycle "a": "x", "y" %}',
      'unused'
    );
    expect(result).toBe('xpy');
  });
});
