/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MigrationTranslationResult } from '../../../../../../../../common/siem_migrations/constants';
import type { MigrateDashboardState } from '../../types';
import type { MigrationDashboardPanel } from '../../sub_graphs/translate_panel/nodes/translation_result/panel_builders';
import { getAggregateDashboardNode } from './aggregate_dashboard';

const panel = (id: string, y: number): MigrationDashboardPanel => ({
  id,
  type: 'vis',
  grid: { x: 0, y, w: 24, h: 8 },
  config: {
    type: 'metric',
    title: id,
    data_source: { type: 'esql', query: 'FROM logs-* | STATS count = COUNT(*)' },
    metrics: [{ type: 'primary', column: 'count' }],
  },
});

describe('getAggregateDashboardNode', () => {
  it('stores a dashboard state with sections nested around their panels', async () => {
    const node = getAggregateDashboardNode();
    const result = await node(
      {
        original_dashboard: { title: 'Migrated', description: 'From Splunk' },
        description: 'From Splunk',
        parsed_original_dashboard: {
          title: 'Migrated',
          panels: [
            { id: 'top', section: undefined },
            { id: 'in-section', section: { id: 'section-1', title: 'Details' } },
          ],
        },
        translated_panels: [
          {
            index: 1,
            title: 'In section',
            data: panel('in-section', 16),
            translation_result: MigrationTranslationResult.FULL,
            comments: [],
          },
          {
            index: 0,
            title: 'Top',
            data: panel('top', 0),
            translation_result: MigrationTranslationResult.FULL,
            comments: [],
          },
        ],
      } as unknown as MigrateDashboardState,
      {}
    );

    const stored = JSON.parse(result.elastic_dashboard?.data ?? '{}');
    expect(stored).toEqual({
      title: 'Migrated',
      description: 'From Splunk',
      panels: [
        panel('top', 0),
        {
          id: 'section-1',
          title: 'Details',
          collapsed: true,
          grid: { y: 16 },
          panels: [panel('in-section', 16)],
        },
      ],
    });
    expect(stored).not.toHaveProperty('attributes');
    expect(result.translation_result).toBe(MigrationTranslationResult.FULL);
  });
});
