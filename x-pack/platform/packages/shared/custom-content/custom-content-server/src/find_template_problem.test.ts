/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findTemplateProblem } from './find_template_problem';

const dataPanel = { queryCount: 1, mustBeStatic: false };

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

  describe('a panel that just lost its queries', () => {
    const lostItsQueries = { queryCount: 0, mustBeStatic: true };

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
      findTemplateProblem('<code>{{ rows.size }}</code>', { queryCount: 0, mustBeStatic: false })
    ).toBeUndefined();
  });

  describe('queries the panel does not have', () => {
    it('reports every queries[n] past the last query, once', () => {
      expect(
        findTemplateProblem(
          '{{ rows.size }}{% for r in queries[1].rows %}{{ r.a.value }}{% endfor %}{{ queries[1].max.a }}{{ queries[2].rows.size }}',
          { queryCount: 1, mustBeStatic: false }
        )
      ).toBe('it reads queries[1], queries[2], but the panel has only 1 query');
    });

    it('accepts every query the panel has, queries[0] included', () => {
      expect(
        findTemplateProblem('{{ queries[0].rows.size }}{{ queries[1].rows.size }}', {
          queryCount: 2,
          mustBeStatic: false,
        })
      ).toBeUndefined();
    });

    it('reads a quoted index as the query it names', () => {
      expect(findTemplateProblem('{{ queries["1"].rows.size }}', dataPanel)).toBe(
        'it reads queries[1], but the panel has only 1 query'
      );
    });

    it('checks only the template itself, never a partial it includes', () => {
      expect(() =>
        findTemplateProblem('{{ rows.size }}{% include "missing" %}', dataPanel)
      ).not.toThrow();
    });

    it('does not guess at a query picked by a variable', () => {
      expect(
        findTemplateProblem(
          '{% for i in (0..3) %}{{ queries[i].rows.size }}{% endfor %}',
          dataPanel
        )
      ).toBeUndefined();
    });
  });
});
