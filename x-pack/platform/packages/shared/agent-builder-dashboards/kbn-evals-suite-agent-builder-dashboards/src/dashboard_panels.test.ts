/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  formatDashboard,
  getControlFields,
  getGroupByColumns,
  getPanelQueryKey,
  normalizeQuery,
  withoutKeyword,
} from './dashboard_panels';
import { control, dashboard, panel } from './test_helpers';

describe('dashboard panels helpers', () => {
  it('reads every BY field of an ES|QL control query, without backticks', () => {
    expect(
      getControlFields({
        type: 'options_list_control',
        config: { esql_query: 'FROM logs | STATS BY `machine.os.keyword`, response' },
      })
    ).toEqual(['machine.os.keyword', 'response']);
  });

  it('reads the DSL field of a control without a query', () => {
    expect(
      getControlFields({ type: 'options_list_control', config: { field_name: 'host' } })
    ).toEqual(['host']);
    expect(getControlFields({ type: 'time_slider_control', config: {} })).toEqual([]);
  });

  it('keys panels by their normalized queries regardless of order and whitespace', () => {
    expect(getPanelQueryKey(['FROM a\n| STATS   COUNT(*)', 'FROM b'])).toEqual(
      getPanelQueryKey(['FROM b', 'FROM a | STATS COUNT(*)'])
    );
    expect(normalizeQuery('  FROM a\n|  STATS COUNT(*) ')).toBe('FROM a | STATS COUNT(*)');
  });

  it('strips only a trailing .keyword', () => {
    expect(withoutKeyword('host.keyword')).toBe('host');
    expect(withoutKeyword('keyword.field')).toBe('keyword.field');
    expect(withoutKeyword('bytes')).toBe('bytes');
  });

  it('lists the control fields in the compact rendering', () => {
    const rendered = formatDashboard(
      dashboard([], { pinned_panels: [control('response.keyword'), control('geo.src')] })
    );
    expect(rendered).toContain('controls: 2 (response.keyword, geo.src)');
  });

  describe('the columns a panel groups by', () => {
    const groupedBy = (...queries: string[]) =>
      Array.from(
        getGroupByColumns(
          panel(
            'p',
            { x: 0, y: 0, w: 24, h: 10 },
            {
              type: 'xy',
              layers: queries.map((query) => ({ data_source: { type: 'esql', query } })),
            }
          )
        )
      );

    it('names each by its assigned name, else its expression text', () => {
      expect(
        groupedBy(
          'FROM logs | STATS c = COUNT(*) BY `Operating system` = machine.os.keyword, BUCKET(@timestamp, 1 hour), host.keyword'
        )
      ).toEqual(['Operating system', 'BUCKET(@timestamp, 1 hour)', 'host.keyword']);
    });

    it('drops what an earlier STATS groups by', () => {
      expect(
        groupedBy('FROM logs | STATS c = COUNT(*) BY url, response | STATS total = SUM(c) BY url')
      ).toEqual(['url']);
    });

    it('drops a name an earlier STATS groups by once a later one computes it', () => {
      expect(
        groupedBy(
          'FROM logs | STATS c = COUNT(*) BY url, code = response | STATS code = TOP(code, 1, "desc", c) BY url'
        )
      ).toEqual(['url']);
    });

    it('adds what an INLINE STATS after the last STATS groups by', () => {
      expect(
        groupedBy(
          'FROM logs | STATS c = COUNT(*) BY url, share | INLINE STATS total = SUM(c) BY share'
        )
      ).toEqual(['url', 'share']);
    });

    it('drops what an INLINE STATS before the last STATS groups by', () => {
      expect(
        groupedBy(
          'FROM logs | INLINE STATS c = COUNT(*) BY host.keyword | STATS total = SUM(c) BY url.keyword'
        )
      ).toEqual(['url.keyword']);
    });

    it('keeps what an INLINE STATS groups by when no STATS follows', () => {
      expect(groupedBy('FROM logs | INLINE STATS c = COUNT(*) BY host.keyword')).toEqual([
        'host.keyword',
      ]);
    });

    it('is empty for a query without STATS', () => {
      expect(groupedBy('FROM logs | KEEP host.keyword')).toEqual([]);
    });

    it('joins the groupings of every layer', () => {
      expect(
        groupedBy(
          'FROM logs | STATS c = COUNT(*) BY host.keyword',
          'FROM logs | STATS c = COUNT(*) BY url.keyword'
        )
      ).toEqual(['host.keyword', 'url.keyword']);
    });
  });
});
