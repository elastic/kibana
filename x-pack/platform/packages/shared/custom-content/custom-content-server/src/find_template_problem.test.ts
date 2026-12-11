/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findTemplateProblem } from './find_template_problem';

const dataPanel = { queryCount: 1, queriesRemoved: false };
const afterRemoval = { queryCount: 1, queriesRemoved: true };

describe('findTemplateProblem', () => {
  describe('syntax', () => {
    it('accepts a template that loops over the rows, and plain HTML', () => {
      expect(
        findTemplateProblem(
          '<ul>{% for r in rows %}<li>{{ r["host"].value }}</li>{% endfor %}</ul>',
          dataPanel
        )
      ).toBeUndefined();
      expect(findTemplateProblem('<div>Hello</div>', dataPanel)).toBeUndefined();
    });

    it('reports a block or an output tag that is not closed', () => {
      expect(findTemplateProblem('<div>{% if true %}Hello</div>', dataPanel)).toContain(
        'invalid Liquid syntax'
      );
      expect(findTemplateProblem('<div>{{ row["host"].value </div>', dataPanel)).toContain(
        'invalid Liquid syntax'
      );
    });
  });

  describe('tags the templates may not use', () => {
    it.each([
      ['include', '{% include some/partial %}'],
      ['include with a quoted path', '{% include "partial.liquid" %}'],
      ['include inside a liquid block', '{% liquid\ninclude some/partial\n%}'],
      ['render', '{% render some/partial %}'],
      ['render with a quoted path', "{% render 'partial.liquid' %}"],
      ['render inside a liquid block', '{% liquid\nrender some/partial\n%}'],
      ['layout', '{% layout layouts/base %}x'],
      ['layout with a quoted path', "{% layout 'layouts/base' %}x"],
      ['block', '{% block x %}y{% endblock %}'],
      ['increment', '{% increment x %}'],
    ])('reports the %s tag as invalid syntax', (_, template) => {
      const problem = findTemplateProblem(template, dataPanel);
      expect(problem).toContain('invalid Liquid syntax');
      expect(problem).toMatch(/tag ".+" not found/);
    });

    it('accepts the allowed tags', () => {
      expect(
        findTemplateProblem(
          [
            '{% assign n = rows.size %}{% capture c %}{{ n }}{% endcapture %}',
            '{% comment %}x{% endcomment %}{% # note %}',
            '{% for r in rows %}{% if r.a %}{% break %}{% elsif r.b %}{% continue %}{% else %}{% endif %}{% endfor %}',
            '{% unless n %}none{% endunless %}{% case n %}{% when 1 %}one{% endcase %}',
            '{% tablerow r in rows cols:2 %}{{ r.x }}{% endtablerow %}',
            '{% raw %}{{ shown as text }}{% endraw %}',
          ].join(''),
          dataPanel
        )
      ).toBeUndefined();
    });
  });

  describe('forbidden filters and tags', () => {
    it.each([
      ['an output', '<p>{{ r.x | raw }}</p>'],
      ['after another filter', '<p>{{ r.x | upcase | raw }}</p>'],
      [
        'inside a loop and a condition',
        '{% for r in rows %}{% if r.a %}{{ r.x | raw }}{% endif %}{% endfor %}',
      ],
      ['in an assign', '{% assign z = q | raw %}{{ z }}'],
      ['in a capture', '{% capture c %}{{ w | raw }}{% endcapture %}{{ c }}'],
    ])('rejects the raw filter %s', (_, template) => {
      expect(findTemplateProblem(template, dataPanel)).toContain('"raw" filter is not allowed');
    });

    it('does not mistake the word raw in text or a column name for the filter', () => {
      expect(
        findTemplateProblem('<p>raw data | raw</p>{{ r["raw"].value }}', dataPanel)
      ).toBeUndefined();
    });

    it.each([
      ['echo', '<p>{% echo r.x %}</p>', 'echo'],
      ['echo inside a liquid block', '{% liquid\n echo r.x\n%}', 'echo'],
      ['cycle', '{% cycle "a", "b" %}', 'cycle'],
      [
        'echo inside a loop',
        '{% for r in rows %}{% if r.a %}{% echo r.x %}{% endif %}{% endfor %}',
        'echo',
      ],
    ])('rejects the %s tag', (_, template, name) => {
      expect(findTemplateProblem(template, dataPanel)).toContain(`"${name}" tag is not allowed`);
    });

    it('does not mistake the words echo and cycle in text or in a column name for the tags', () => {
      expect(
        findTemplateProblem(
          '<p>echo cycle</p>{{ r["echo"].value }}{{ r["cycle"].value }}',
          dataPanel
        )
      ).toBeUndefined();
    });

    it('also rejects them on an edit that removed queries', () => {
      expect(findTemplateProblem('{{ r.x | raw }}', afterRemoval)).toContain(
        '"raw" filter is not allowed'
      );
    });
  });

  describe('a panel that just lost its queries', () => {
    const lostItsQueries = { queryCount: 0, queriesRemoved: true };

    it('reports any Liquid left in it, which it would show as raw text', () => {
      expect(
        findTemplateProblem('<p>{% for r in rows %}{{ r.c.value }}{% endfor %}</p>', lostItsQueries)
      ).toContain('shown as plain HTML');
      expect(findTemplateProblem('<p>{{ "x" | upcase }}</p>', lostItsQueries)).toBeDefined();
    });

    it('accepts plain HTML, CSS braces included', () => {
      expect(
        findTemplateProblem('<style>.a { color: red; }</style><p>Static</p>', lostItsQueries)
      ).toBeUndefined();
    });
  });

  it('lets a static panel that never had data show Liquid as text', () => {
    expect(
      findTemplateProblem('<code>{{ rows.size }}</code>', { queryCount: 0, queriesRemoved: false })
    ).toBeUndefined();
  });

  describe('queries the panel does not have', () => {
    it('reports every queries[n] past the last query, once', () => {
      expect(
        findTemplateProblem(
          '{{ rows.size }}{% for r in queries[1].rows %}{{ r.a.value }}{% endfor %}{{ queries[1].max.a }}{{ queries[2].rows.size }}',
          afterRemoval
        )
      ).toBe('it reads queries[1], queries[2], but the panel has only 1 query');
    });

    it('accepts every query the panel has, queries[0] included', () => {
      expect(
        findTemplateProblem('{{ queries[0].rows.size }}{{ queries[1].rows.size }}', {
          queryCount: 2,
          queriesRemoved: true,
        })
      ).toBeUndefined();
    });

    it('reads a quoted index as the query it names', () => {
      expect(findTemplateProblem('{{ queries["1"].rows.size }}', afterRemoval)).toBe(
        'it reads queries[1], but the panel has only 1 query'
      );
    });

    it('reports an include as invalid syntax before it checks the queries', () => {
      expect(
        findTemplateProblem(
          '{{ queries[1].rows.size }}{% include "partial.liquid" %}',
          afterRemoval
        )
      ).toContain('invalid Liquid syntax');
    });

    it('leaves query references alone on an edit that removed nothing', () => {
      expect(
        findTemplateProblem(
          '{% if queries[1] %}{{ queries[1].rows.size }}{% else %}{{ rows.size }}{% endif %}',
          dataPanel
        )
      ).toBeUndefined();
    });

    it('does not guess at a query picked by a variable', () => {
      expect(
        findTemplateProblem(
          '{% for i in (0..3) %}{{ queries[i].rows.size }}{% endfor %}',
          afterRemoval
        )
      ).toBeUndefined();
    });
  });
});
