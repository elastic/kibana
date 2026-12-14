/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import { VISUALIZE_EMBEDDABLE_TYPE } from '@kbn/visualizations-common';
import { buildVegaSavedVis } from '@kbn/agent-builder-visualizations-common';
import { VEGA_EMBEDDABLE_TYPE, VEGA_MAX_FILTERS } from '@kbn/vega-constants';
import type { DashboardAttachmentData } from '../types';
import { attachmentDataToDashboardState } from './from_attachment';
import { dashboardStateToAttachmentData } from './to_attachment';

const SPEC = JSON.stringify(
  { $schema: 'https://vega.github.io/schema/vega-lite/v6.json', mark: 'bar' },
  null,
  2
);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const grid = { x: 0, y: 0, w: 24, h: 15 };

const panelSettings = {
  title: 'Panel title edited',
  description: 'Panel description edited',
  hide_title: true,
  hide_border: true,
  drilldowns: [{ id: 'd1' }],
};

describe('Vega dashboard panel conversion', () => {
  it.each([
    ['json', { format: 'json', value: JSON.parse(SPEC) }],
    ['hjson', { format: 'hjson', value: '{\n  // bars\n  mark: bar\n}' }],
  ])('round-trips a native `vega` panel with a %s spec unchanged', (_format, spec) => {
    const panel = {
      type: VEGA_EMBEDDABLE_TYPE,
      id: 'p1',
      grid,
      config: {
        ...panelSettings,
        query: { language: 'kql', expression: 'host.name: "a"' },
        filters: [{ condition: { field: 'host.name', operator: 'is', value: 'a' } }],
        spec,
      },
    };
    const attachmentData = { title: 'Dash', panels: [panel] } as unknown as DashboardAttachmentData;

    const dashboardState = attachmentDataToDashboardState(attachmentData);

    expect(dashboardState.panels).toEqual([panel]);
    expect(dashboardStateToAttachmentData(dashboardState).panels).toEqual([panel]);
  });

  it('from_attachment reads the string spec of a `vega` panel saved before native panels as HJSON', () => {
    const attachmentData = {
      title: 'Dash',
      panels: [
        { type: VEGA_EMBEDDABLE_TYPE, id: 'p1', grid, config: { spec: SPEC, title: 'Chart' } },
      ],
    } as unknown as DashboardAttachmentData;

    expect(attachmentDataToDashboardState(attachmentData).panels).toEqual([
      {
        type: VEGA_EMBEDDABLE_TYPE,
        id: 'p1',
        grid,
        config: { spec: { format: 'hjson', value: SPEC }, title: 'Chart' },
      },
    ]);
  });

  it('to_attachment reads a by-value legacy-vis Vega panel as a native `vega` panel with a new, stable id', () => {
    const state = {
      panels: [
        {
          type: VISUALIZE_EMBEDDABLE_TYPE,
          id: 'p1',
          grid,
          config: {
            title: undefined,
            savedVis: buildVegaSavedVis({
              spec: SPEC,
              title: 'Chart',
              description: 'Desc',
            }),
          },
        },
      ],
    } as unknown as DashboardState;

    const attachmentData = dashboardStateToAttachmentData(state);

    expect(attachmentData.panels).toEqual([
      {
        type: VEGA_EMBEDDABLE_TYPE,
        id: expect.stringMatching(UUID),
        grid,
        config: {
          spec: { format: 'json', value: JSON.parse(SPEC) },
          title: 'Chart',
          description: 'Desc',
        },
      },
    ]);
    expect(dashboardStateToAttachmentData(state).panels[0].id).toBe(attachmentData.panels[0].id);
  });

  it('to_attachment preserves panel-level settings (title, description, hide_*, drilldowns) over savedVis values', () => {
    const state = {
      panels: [
        {
          type: VISUALIZE_EMBEDDABLE_TYPE,
          id: 'p1',
          grid,
          config: {
            ...panelSettings,
            savedVis: buildVegaSavedVis({
              spec: SPEC,
              title: 'Original savedVis title',
              description: 'Original savedVis description',
            }),
          },
        },
      ],
    } as unknown as DashboardState;

    const attachmentData = dashboardStateToAttachmentData(state);

    expect(attachmentData.panels).toEqual([
      {
        type: VEGA_EMBEDDABLE_TYPE,
        id: expect.stringMatching(UUID),
        grid,
        config: { ...panelSettings, spec: { format: 'json', value: JSON.parse(SPEC) } },
      },
    ]);
  });

  it('to_attachment keeps an HJSON spec as text and carries the visualization query and filters over', () => {
    const hjsonSpec = '{\n  // bars\n  mark: bar\n}';
    const savedVis = buildVegaSavedVis({ spec: hjsonSpec });
    const state = {
      panels: [
        {
          type: VISUALIZE_EMBEDDABLE_TYPE,
          id: 'p1',
          grid,
          config: {
            savedVis: {
              ...savedVis,
              data: {
                ...savedVis.data,
                searchSource: {
                  query: { query: 'host.name: "a"', language: 'kuery' },
                  filter: [
                    {
                      meta: { key: 'host.name', params: { query: 'a' }, type: 'phrase' },
                      query: { match_phrase: { 'host.name': 'a' } },
                    },
                  ],
                },
              },
            },
          },
        },
      ],
    } as unknown as DashboardState;

    const [panel] = dashboardStateToAttachmentData(state).panels;

    expect(panel).toMatchObject({
      type: VEGA_EMBEDDABLE_TYPE,
      config: {
        spec: { format: 'hjson', value: hjsonSpec },
        query: { expression: 'host.name: "a"', language: 'kql' },
        filters: [expect.objectContaining({ condition: expect.any(Object) })],
      },
    });
  });

  it('to_attachment reads a legacy-vis Vega panel with an empty spec as a native `vega` panel', () => {
    const state = {
      panels: [
        {
          type: VISUALIZE_EMBEDDABLE_TYPE,
          id: 'p1',
          grid,
          config: { savedVis: buildVegaSavedVis({ spec: '' }) },
        },
      ],
    } as unknown as DashboardState;

    expect(dashboardStateToAttachmentData(state).panels).toEqual([
      {
        type: VEGA_EMBEDDABLE_TYPE,
        id: expect.stringMatching(UUID),
        grid,
        config: { spec: { format: 'hjson', value: '' }, title: '', description: '' },
      },
    ]);
  });

  it('to_attachment leaves a legacy-vis Vega panel without a spec as legacy-vis', () => {
    const savedVis = { ...buildVegaSavedVis({ spec: SPEC }), params: {} };
    const panel = { type: VISUALIZE_EMBEDDABLE_TYPE, id: 'p1', grid, config: { savedVis } };
    const state = { panels: [panel] } as unknown as DashboardState;

    expect(dashboardStateToAttachmentData(state).panels).toEqual([panel]);
  });

  it('to_attachment leaves a legacy-vis Vega panel with more filters than a `vega` panel takes as legacy-vis', () => {
    const savedVis = buildVegaSavedVis({ spec: SPEC });
    const filter = {
      meta: { key: 'host.name', params: { query: 'a' }, type: 'phrase' },
      query: { match_phrase: { 'host.name': 'a' } },
    };
    const panel = {
      type: VISUALIZE_EMBEDDABLE_TYPE,
      id: 'p1',
      grid,
      config: {
        savedVis: {
          ...savedVis,
          data: {
            ...savedVis.data,
            searchSource: { filter: Array.from({ length: VEGA_MAX_FILTERS + 1 }, () => filter) },
          },
        },
      },
    };
    const state = { panels: [panel] } as unknown as DashboardState;

    expect(dashboardStateToAttachmentData(state).panels).toEqual([panel]);
  });
});
