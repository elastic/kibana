/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dashboard, metric, panel, xy } from '../test_helpers';
import { findViolations } from './dashboard_rules';
import type { ChartRuleId } from './chart_rules';

const grid = { x: 0, y: 0, w: 24, h: 10 };

const violationsOf = (rule: ChartRuleId, config: Record<string, unknown>, id = 'p') =>
  findViolations(dashboard([panel(id, grid, config)]), [rule]);

describe('chart rules', () => {
  it('wants no title on metrics and a title on breakdown charts', () => {
    expect(
      findViolations(dashboard([metric('m', grid, undefined, { title: 'Total' })]), [
        'summary_panel_titled',
      ])
    ).toHaveLength(1);
    expect(findViolations(dashboard([metric('m', grid)]), ['summary_panel_titled'])).toEqual([]);
    expect(
      findViolations(dashboard([xy('x', grid, { title: '' })]), ['chart_panel_untitled'])
    ).toHaveLength(1);
    expect(findViolations(dashboard([xy('x', grid)]), ['chart_panel_untitled'])).toEqual([]);
  });

  it('treats an axis title as hidden only when visible is false', () => {
    expect(
      findViolations(
        dashboard([
          xy('x', grid, {
            axis: {
              x: { title: { text: 'Time', visible: false } },
              y: { title: { visible: false } },
            },
          }),
        ]),
        ['xy_axis_title']
      )
    ).toEqual([]);
    const shown = findViolations(
      dashboard([
        xy('x', grid, {
          axis: { x: { title: { text: 'Time' } }, y: { title: { visible: false } } },
        }),
      ]),
      ['xy_axis_title']
    );
    expect(shown[0]?.path).toBe('axis.x.title');
  });

  it('flags only an explicit solid fill on area layers', () => {
    expect(
      findViolations(dashboard([xy('x', grid, {}, { type: 'area' })]), ['area_solid_fill'])
    ).toEqual([]);
    expect(
      findViolations(
        dashboard([xy('x', grid, { styling: { areas: { fill: 'gradient' } } }, { type: 'area' })]),
        ['area_solid_fill']
      )
    ).toEqual([]);
    expect(
      findViolations(
        dashboard([xy('x', grid, { styling: { areas: { fill: 'solid' } } }, { type: 'area' })]),
        ['area_solid_fill']
      )
    ).toHaveLength(1);
    expect(findViolations(dashboard([xy('x', grid)]), ['area_solid_fill'])).toEqual([]);
  });

  it('wants xy legends outside at the bottom with a visibility set, and pie legends left alone', () => {
    const right = findViolations(dashboard([xy('x', grid, { legend: { position: 'right' } })]), [
      'xy_legend',
    ]);
    expect(right[0]?.detail).toContain('position is right');
    expect(right[0]?.detail).toContain('visibility is unset');
    expect(findViolations(dashboard([xy('x', grid)]), ['xy_legend'])).toEqual([]);
    expect(
      violationsOf('pie_legend_set', { type: 'pie', legend: { visibility: 'visible' } })
    ).toHaveLength(1);
    expect(violationsOf('pie_legend_set', { type: 'pie' })).toEqual([]);
  });

  describe('metric_colors_background', () => {
    const metricWith = (primary: Record<string, unknown>) =>
      violationsOf('metric_colors_background', {
        type: 'metric',
        metrics: [{ type: 'primary', column: 'Value', ...primary }],
      });

    it('reads apply_color_to on the metric entry, not the panel root', () => {
      expect(
        metricWith({ apply_color_to: 'background', color: { type: 'static', color: '#f00' } })[0]
          ?.path
      ).toBe('metrics[0].apply_color_to');
      expect(
        violationsOf('metric_colors_background', {
          type: 'metric',
          apply_color_to: 'background',
          metrics: [{ type: 'primary', column: 'Value' }],
        })
      ).toEqual([]);
    });

    it('treats a defaulted auto color as no color', () => {
      expect(metricWith({ apply_color_to: 'value', color: { type: 'auto' } })[0]?.detail).toContain(
        'without a color'
      );
      expect(metricWith({ apply_color_to: 'value' })).toHaveLength(1);
      expect(
        metricWith({ apply_color_to: 'value', color: { type: 'static', color: '#00f' } })
      ).toEqual([]);
    });
  });

  describe('table_decoration', () => {
    const QUERY =
      'FROM logs | STATS requests = COUNT(*), bytes = SUM(bytes), errors = COUNT(*) WHERE response.keyword >= "500" BY os = machine.os.keyword | EVAL rate = 100.0 * errors / requests';
    const negativeDistributedPalette = { type: 'distributed_palette', palette: 'negative' };
    // The categorical color Lens gives a keyword column: palette colors in the order values come.
    const defaultCategoricalPalette = { mode: 'categorical', palette: 'default', mapping: [] };
    const severityColor = (index: number) => ({
      type: 'from_palette',
      palette: 'severity',
      index,
    });
    // HTTP codes colored by what each means, then gray for any other code.
    const mappedCodes = {
      mode: 'categorical',
      palette: 'severity',
      mapping: [
        { values: ['200', '201'], color: severityColor(0) },
        { values: ['404'], color: severityColor(3) },
        { values: ['503'], color: severityColor(4) },
      ],
    };
    const severityCategoricalPalette = { ...mappedCodes, unassigned: severityColor(5) };
    const os = { column: 'os' };
    const requests = { column: 'requests' };
    const badge = (
      column: string,
      color: Record<string, unknown> = negativeDistributedPalette
    ) => ({
      column,
      apply_color_to: 'badge',
      color,
    });
    const tableWith = (
      rows: Array<Record<string, unknown>>,
      metrics: Array<Record<string, unknown>>,
      query = QUERY
    ) =>
      violationsOf('table_decoration', {
        type: 'data_table',
        data_source: { type: 'esql', query },
        rows,
        metrics,
      });

    it('accepts one badge whatever its palette or color steps', () => {
      expect(tableWith([os], [requests, badge('rate')])).toEqual([]);
      // The rule cannot see which direction is worse, so any explicit color passes.
      expect(
        tableWith(
          [os],
          [requests, badge('success_rate', { ...negativeDistributedPalette, palette: 'positive' })],
          `${QUERY} | EVAL success_rate = 100 - rate`
        )
      ).toEqual([]);
      const statusBands = {
        type: 'dynamic',
        range: 'absolute',
        steps: [
          { lt: 1, color: '#24c292' },
          { gte: 1, lt: 5, color: '#fcd883' },
          { gte: 5, color: '#f6726a' },
        ],
      };
      expect(tableWith([os], [requests, badge('rate', statusBands)])).toEqual([]);
    });

    it('does not count a stored color without apply_color_to', () => {
      expect(
        tableWith(
          [os],
          [
            { ...requests, color: { type: 'auto' } },
            { column: 'rate', color: negativeDistributedPalette },
          ]
        )
      ).toEqual([]);
    });

    it('flags a second decorated column, a progress bar included', () => {
      const [twoBadges] = tableWith([os], [badge('requests'), badge('rate')]);
      expect(twoBadges?.detail).toBe('decorates 2 columns (requests, rate); at most one');
      expect(twoBadges?.path).toBe('metrics[1].apply_color_to');
      expect(
        tableWith([os], [badge('rate'), { column: 'bytes', apply_color_to: 'progress_bar' }])
      ).toHaveLength(1);
    });

    it('accepts a measure placed in rows and counts it with the metrics', () => {
      expect(tableWith([os, badge('rate')], [requests])).toEqual([]);
      expect(tableWith([os, badge('rate')], [requests, badge('bytes')])[0]?.path).toBe(
        'metrics[1].apply_color_to'
      );
    });

    it('flags an empty mapping on a grouping in rows or metrics', () => {
      const [inRows] = tableWith([badge('os', defaultCategoricalPalette)], [requests]);
      expect(inRows?.detail).toBe(
        'badge on grouping "os" requires explicit value mappings or absolute steps'
      );
      expect(inRows?.path).toBe('rows[0].color');
      expect(tableWith([], [badge('os', defaultCategoricalPalette), requests])[0]?.path).toBe(
        'metrics[0].color'
      );
    });

    describe('codes and levels the query groups by', () => {
      // Codes the query groups by, next to a count: the codes are the column worth a badge.
      const BY_CODES_QUERY = 'FROM logs | STATS requests = COUNT(*) BY response.keyword';
      const severitySteps = (range: string) => ({
        type: 'dynamic',
        range,
        steps: [
          { lt: 300, color: '#24c292' },
          { gte: 300, lt: 400, color: '#b5e5f2' },
          { gte: 400, lt: 500, color: '#ff995e' },
          { gte: 500, color: '#ee4c48' },
        ],
      });

      it('accepts a color per value: a mapping on text codes, absolute steps on numeric ones', () => {
        expect(
          tableWith(
            [badge('response.keyword', severityCategoricalPalette)],
            [requests],
            BY_CODES_QUERY
          )
        ).toEqual([]);
        expect(
          tableWith(
            [badge('code', severitySteps('absolute'))],
            [requests],
            'FROM logs | STATS requests = COUNT(*) BY code = TO_INTEGER(response.keyword)'
          )
        ).toEqual([]);
      });

      it('accepts a mapped badge independently of the field name', () => {
        const levels = {
          ...severityCategoricalPalette,
          mapping: [{ values: ['ERROR'], color: severityColor(3) }],
        };
        expect(
          tableWith(
            [badge('Severity', levels)],
            [requests],
            'FROM logs | STATS requests = COUNT(*) BY Severity = custom_level'
          )
        ).toEqual([]);
      });

      it.each(['background', 'value'])('rejects %s even with a fixed color per value', (target) => {
        const column = {
          ...badge('response.keyword', severityCategoricalPalette),
          apply_color_to: target,
        };
        expect(tableWith([column], [requests], BY_CODES_QUERY)[0]?.path).toBe(
          'rows[0].apply_color_to'
        );
      });

      it('leaves the fallback color to scenario-specific checks', () => {
        expect(
          tableWith([badge('response.keyword', mappedCodes)], [requests], BY_CODES_QUERY)
        ).toEqual([]);
      });

      it('rejects automatic assignments even alongside explicit mappings', () => {
        const automatic = { values: [], color: severityColor(0) };
        for (const mapping of [[automatic], [...mappedCodes.mapping, automatic]]) {
          const color = { ...severityCategoricalPalette, mapping };
          expect(
            tableWith([badge('response.keyword', color)], [requests], BY_CODES_QUERY)
          ).toHaveLength(1);
        }
      });

      it('flags any other color: an empty mapping, a palette, auto or percentage steps', () => {
        const otherColors = [
          defaultCategoricalPalette,
          negativeDistributedPalette,
          { type: 'auto' },
          severitySteps('percentage'),
        ];
        otherColors.forEach((color) => {
          expect(
            tableWith([badge('response.keyword', color)], [requests], BY_CODES_QUERY)[0]?.detail
          ).toBe(
            'badge on grouping "response.keyword" requires explicit value mappings or absolute steps'
          );
        });
      });
    });

    it('reads quoted, computed and inline group-by columns', () => {
      expect(
        tableWith(
          [badge('Operating system', defaultCategoricalPalette)],
          [requests],
          'FROM logs | STATS requests = COUNT(*) BY `Operating system` = machine.os.keyword'
        )
      ).toHaveLength(1);
      expect(
        tableWith(
          [badge('BUCKET(@timestamp, 1 hour)')],
          [requests],
          'FROM logs | STATS requests = COUNT(*) BY BUCKET(@timestamp, 1 hour), host.keyword'
        )
      ).toHaveLength(1);
      expect(
        tableWith(
          [badge('host.keyword', defaultCategoricalPalette)],
          [requests],
          'FROM logs | INLINE STATS requests = COUNT(*) BY host.keyword'
        )
      ).toHaveLength(1);
    });

    it('flags a badge left without a color', () => {
      const [auto] = tableWith([os], [requests, badge('rate', { type: 'auto' })]);
      expect(auto?.detail).toContain('"rate" is decorated without a color');
      expect(auto?.path).toBe('metrics[1].apply_color_to');
      expect(tableWith([os], [requests, { column: 'rate', apply_color_to: 'badge' }])).toHaveLength(
        1
      );
    });

    it('accepts a progress bar with no color', () => {
      expect(tableWith([os], [{ column: 'rate', apply_color_to: 'progress_bar' }])).toEqual([]);
    });

    describe('categorical badge on a column of codes', () => {
      // A column of codes the query computes next to a count.
      const CODES_QUERY =
        'FROM logs | STATS requests = COUNT(*), worst_code = TOP(response.keyword, 1, "desc") BY url = url.keyword';
      const codesTable = (color: Record<string, unknown>) =>
        tableWith([{ column: 'url' }], [requests, badge('worst_code', color)], CODES_QUERY);

      it('accepts a mapping with an unassigned color', () => {
        expect(codesTable(severityCategoricalPalette)).toEqual([]);
      });

      it('does not require explicit mappings outside a grouping', () => {
        expect(codesTable(defaultCategoricalPalette)).toEqual([]);
        expect(codesTable({ mode: 'categorical', palette: 'severity' })).toEqual([]);
      });

      it('does not require an unassigned color outside a grouping', () => {
        expect(codesTable(mappedCodes)).toEqual([]);
      });
    });
  });

  it('flags legacy palettes anywhere in the config', () => {
    const found = violationsOf('legacy_palette', {
      type: 'pie',
      group_by: [{ column: 'os', color: { mode: 'categorical', palette: 'eui_amsterdam' } }],
    });
    expect(found[0]?.path).toBe('group_by[0].color.palette');
  });

  it('flags static series colors but not reference lines', () => {
    expect(
      findViolations(
        dashboard([
          xy(
            'x',
            grid,
            {},
            { y: [{ column: 'Requests', color: { type: 'static', color: '#f00' } }] }
          ),
        ]),
        ['static_color_override']
      )
    ).toHaveLength(1);
    const withReference = xy('x', grid, {
      layers: [
        {
          type: 'bar',
          data_source: { type: 'esql', query: 'FROM logs | STATS c = COUNT(*)' },
          y: [{ column: 'c' }],
        },
        {
          type: 'reference_lines',
          thresholds: [{ value: 10, color: { type: 'static', color: '#f00' } }],
        },
      ],
    });
    expect(findViolations(dashboard([withReference]), ['static_color_override'])).toEqual([]);
  });

  describe('percent_format_on_0_100', () => {
    const percentMetric = (query: string, column = 'Error rate') =>
      violationsOf('percent_format_on_0_100', {
        type: 'metric',
        data_source: { type: 'esql', query },
        metrics: [{ type: 'primary', column, format: { type: 'percent' } }],
      });

    it('flags a percent format on a column the query already scales to 0–100', () => {
      expect(percentMetric('FROM logs | STATS `Error rate` = 100 * AVG(is_error)')).toHaveLength(1);
      expect(percentMetric('FROM logs | STATS `Error rate` = AVG(is_error) * 100.0')).toHaveLength(
        1
      );
    });

    it('reads the whole expression past commas inside parentheses', () => {
      expect(
        percentMetric(
          'FROM logs | EVAL `Error rate` = ROUND(errors / total, 4) * 100 | KEEP `Error rate`'
        )
      ).toHaveLength(1);
      expect(
        percentMetric('FROM logs | STATS `Error rate` = AVG(x) * 100, other = COUNT(*)')
      ).toHaveLength(1);
    });

    it('accepts a percent format on a 0–1 ratio', () => {
      expect(percentMetric('FROM logs | STATS `Error rate` = AVG(is_error)')).toEqual([]);
      expect(
        percentMetric('FROM logs | STATS `Error rate` = AVG(is_error), total = COUNT(*) * 100')
      ).toEqual([]);
    });
  });
});
