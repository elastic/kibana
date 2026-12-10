/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardAttachmentData } from '@kbn/agent-builder-dashboards-common';
import { dashboard, panel, xy } from '../test_helpers';
import type { DashboardAgentEvaluator, PanelEditGold } from '../types';
import {
  dashboardChartStylingEvaluator,
  dashboardColorFormatEvaluator,
} from './dashboard_rule_evaluators';

const grid = { x: 0, y: 0, w: 24, h: 10 };

const evaluateWith = (
  evaluator: DashboardAgentEvaluator,
  board: DashboardAttachmentData,
  panelEdits?: readonly PanelEditGold[]
) =>
  evaluator.evaluate({
    input: { question: 'q' },
    expected: { panelEdits },
    metadata: undefined,
    output: { errors: [], messages: [], steps: [], dashboard: board },
  });

/** A table with the Lens default `auto` badge on its count, which `table_decoration` flags. */
const autoBadgeTable = (id: string) =>
  panel(id, grid, {
    type: 'data_table',
    title: 'Requests by URL',
    data_source: { type: 'esql', query: 'FROM logs | STATS `Requests` = COUNT(*) BY url.keyword' },
    rows: [{ column: 'url.keyword' }],
    metrics: [{ column: 'Requests', apply_color_to: 'badge', color: { type: 'auto' } }],
  });

describe('dashboard rule evaluators', () => {
  describe('Chart Styling', () => {
    const board = dashboard([autoBadgeTable('asked'), autoBadgeTable('unasked')]);

    it('flags table decorations the gold does not ask for', async () => {
      const result = await evaluateWith(dashboardChartStylingEvaluator, board);
      expect(result.score).toBe(0);
      expect(result.explanation).toContain('table_decoration');
    });

    it('leaves a table whose gold lists decoratedTableColumns to Panel Edits', async () => {
      const result = await evaluateWith(dashboardChartStylingEvaluator, board, [
        { panel: 'asked', decoratedTableColumns: ['Requests'] },
      ]);
      expect(result.score).toBe(0.5);
    });
  });
});
