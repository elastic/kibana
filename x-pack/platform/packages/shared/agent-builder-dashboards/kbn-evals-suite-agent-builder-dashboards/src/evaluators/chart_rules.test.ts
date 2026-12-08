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
    const negative = { type: 'distributed_palette', palette: 'negative' };
    const categorical = { mode: 'categorical', palette: 'severity', mapping: [] };
    const os = { column: 'os' };
    const requests = { column: 'requests' };
    const badge = (column: string, color: Record<string, unknown> = negative) => ({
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

    it('accepts a plain table and one colored badge on a measure', () => {
      expect(tableWith([os], [requests, { column: 'bytes' }, { column: 'rate' }])).toEqual([]);
      expect(tableWith([os], [requests, badge('rate')])).toEqual([]);
      // The rule cannot see which direction is worse, so any explicit palette passes.
      expect(
        tableWith(
          [os],
          [requests, badge('success_rate', { ...negative, palette: 'positive' })],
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
            { column: 'rate', color: negative },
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

    it('flags a decorated column the query groups by, in rows or metrics', () => {
      const [inRows] = tableWith([badge('os', categorical)], [requests]);
      expect(inRows?.detail).toBe('decorates "os", which the query groups by');
      expect(inRows?.path).toBe('rows[0].apply_color_to');
      expect(tableWith([], [badge('os', categorical), requests])[0]?.path).toBe(
        'metrics[0].apply_color_to'
      );
    });

    it('reads quoted, computed and inline group-by columns', () => {
      expect(
        tableWith(
          [badge('Operating system', categorical)],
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
          [badge('host.keyword', categorical)],
          [requests],
          'FROM logs | INLINE STATS requests = COUNT(*) BY host.keyword'
        )
      ).toHaveLength(1);
    });

    it('ignores BY and commas inside quoted names and comments', () => {
      const query =
        'FROM logs | STATS `Requests by OS, all` = COUNT(*), rate = AVG(x) BY os = machine.os.keyword';
      expect(tableWith([os], [{ column: 'Requests by OS, all' }, badge('rate')], query)).toEqual(
        []
      );
      expect(tableWith([badge('os', categorical)], [badge('rate')], query)[0]?.detail).toContain(
        'groups by'
      );
      expect(
        tableWith(
          [badge('host.keyword', categorical)],
          [requests],
          'FROM logs\n| STATS requests = COUNT(*) // per os, by host\n  BY host.keyword'
        )[0]?.detail
      ).toBe('decorates "host.keyword", which the query groups by');
    });

    it('flags a badge left without a color', () => {
      const [auto] = tableWith([os], [requests, badge('rate', { type: 'auto' })]);
      expect(auto?.detail).toContain('"rate" is decorated without a color');
      expect(auto?.path).toBe('metrics[1].apply_color_to');
      expect(tableWith([os], [requests, { column: 'rate', apply_color_to: 'badge' }])).toHaveLength(
        1
      );
    });

    it('leaves categorical badges and progress bars to their own color rules', () => {
      const query = `${QUERY} | EVAL level = CASE(rate > 5, "high", "low")`;
      expect(tableWith([os], [requests, badge('level', categorical)], query)).toEqual([]);
      expect(tableWith([os], [{ column: 'rate', apply_color_to: 'progress_bar' }])).toEqual([]);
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
