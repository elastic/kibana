/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Filter } from '@kbn/es-query';
import { loggerMock } from '@kbn/logging-mocks';
import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import { vegaByValuePanelSchema } from '@kbn/vega-schemas';
import {
  getLegacyVegaExceededLimitMessage,
  getLegacyVegaReplacementPanel,
  type LegacyVegaSavedVis,
} from './get_legacy_vega_replacement_panel';

const getSavedVis = ({
  spec = '{ mark: point }',
  searchSource = {},
}: {
  spec?: unknown;
  searchSource?: NonNullable<LegacyVegaSavedVis['data']>['searchSource'];
} = {}): LegacyVegaSavedVis => ({
  title: 'Legacy Vega',
  description: 'Legacy description',
  params: { spec },
  data: { searchSource },
});

const filter: Filter = {
  meta: {
    index: 'logs-data-view',
    key: 'host.name',
    params: { query: 'web-1' },
    type: 'phrase',
  },
  query: { match_phrase: { 'host.name': 'web-1' } },
};

describe('getLegacyVegaReplacementPanel', () => {
  test('keeps panel settings and an HJSON spec as text', () => {
    expect(
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis(),
        panelConfig: {
          title: 'Panel title',
          description: 'Panel description',
          hide_title: true,
          hide_border: true,
          time_range: { from: 'now-15m', to: 'now' },
          drilldowns: [{ label: 'Go', trigger: 'on_open_panel_menu', type: 'url_drilldown' }],
        },
      })
    ).toEqual({
      title: 'Panel title',
      description: 'Panel description',
      hide_title: true,
      hide_border: true,
      time_range: { from: 'now-15m', to: 'now' },
      drilldowns: [{ label: 'Go', trigger: 'on_open_panel_menu', type: 'url_drilldown' }],
      spec: { format: 'hjson', value: '{ mark: point }' },
    });
  });

  test('falls back to the visualization title and description', () => {
    expect(getLegacyVegaReplacementPanel({ savedVis: getSavedVis(), panelConfig: {} })).toEqual({
      title: 'Legacy Vega',
      description: 'Legacy description',
      spec: { format: 'hjson', value: '{ mark: point }' },
    });
  });

  test('converts a strict JSON object spec to a JSON spec', () => {
    expect(
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({ spec: '{"mark":"point"}' }),
        panelConfig: {},
      }).spec
    ).toEqual({ format: 'json', value: { mark: 'point' } });
  });

  test('keeps a JSON spec that is not an object as HJSON', () => {
    expect(
      getLegacyVegaReplacementPanel({ savedVis: getSavedVis({ spec: '[1, 2]' }), panelConfig: {} })
        .spec
    ).toEqual({ format: 'hjson', value: '[1, 2]' });
  });

  test('converts the visualization query and filters', () => {
    const { query, filters } = getLegacyVegaReplacementPanel({
      savedVis: getSavedVis({
        searchSource: { query: { query: 'status:200', language: 'lucene' }, filter: [filter] },
      }),
      panelConfig: {},
    });

    expect(query).toEqual({ expression: 'status:200', language: 'lucene' });
    expect(filters).toHaveLength(1);
    expect(filters![0]).toMatchObject({ data_view_id: 'logs-data-view' });
  });

  test('omits an empty query, empty filters, and ES|QL queries', () => {
    const state = getLegacyVegaReplacementPanel({
      savedVis: getSavedVis({
        searchSource: { query: { query: '', language: 'kuery' }, filter: [] },
      }),
      panelConfig: {},
    });
    expect(state).not.toHaveProperty('query');
    expect(state).not.toHaveProperty('filters');

    expect(
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({ searchSource: { query: { esql: 'FROM logs' } } }),
        panelConfig: {},
      })
    ).not.toHaveProperty('query');
  });

  test('returns state that the vega panel schema accepts unchanged', () => {
    const states = [
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis(),
        panelConfig: {
          hide_title: true,
          hide_border: true,
          time_range: { from: 'now-15m', to: 'now' },
        },
      }),
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({ spec: '{"mark":"point"}' }),
        panelConfig: {},
      }),
      getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({
          searchSource: { query: { query: 'status:200', language: 'kuery' }, filter: [filter] },
        }),
        panelConfig: {},
      }),
    ];

    states.forEach((state) => expect(vegaByValuePanelSchema.parse(state)).toEqual(state));
  });

  test('legacy panel keys are stripped by the vega panel schema', () => {
    const legacyPanelConfig = { title: 'Panel title', uiState: {}, enhancements: {} };
    const state = getLegacyVegaReplacementPanel({
      savedVis: getSavedVis(),
      panelConfig: legacyPanelConfig,
    });

    expect(vegaByValuePanelSchema.parse(state)).toEqual({
      title: 'Panel title',
      description: 'Legacy description',
      spec: { format: 'hjson', value: '{ mark: point }' },
    });
  });

  test('drops a filter that cannot be converted and logs a warning', () => {
    const logger = loggerMock.create();
    const { filters } = getLegacyVegaReplacementPanel({
      savedVis: getSavedVis({
        searchSource: { filter: [filter, null as unknown as Filter] },
      }),
      panelConfig: {},
      logger,
    });

    expect(filters).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('filter is null, undefined, or not an object')
    );
  });

  test('drops a query stored as Elasticsearch DSL and logs a warning', () => {
    const logger = loggerMock.create();
    const state = getLegacyVegaReplacementPanel({
      savedVis: getSavedVis({
        searchSource: { query: { query: { match_all: {} }, language: 'lucene' }, filter: [filter] },
      }),
      panelConfig: {},
      logger,
    });

    expect(state).not.toHaveProperty('query');
    expect(state.filters).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Dropped a legacy Vega panel query stored as Elasticsearch DSL'
    );
  });

  describe('a panel over the vega limits', () => {
    test('is replaced when its HJSON spec is over the length limit, and fails vega validation', () => {
      const spec = `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}`;
      const config = getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({ spec }),
        panelConfig: {},
      });

      expect(config.spec).toEqual({ format: 'hjson', value: spec });
      expect(() => vegaByValuePanelSchema.parse(config)).toThrow();
    });

    test('is replaced when it has more filters than the limit, and fails vega validation', () => {
      const filters = Array.from({ length: VEGA_MAX_FILTERS + 1 }, () => filter);
      const config = getLegacyVegaReplacementPanel({
        savedVis: getSavedVis({ searchSource: { filter: filters } }),
        panelConfig: {},
      });

      expect(config.filters).toHaveLength(VEGA_MAX_FILTERS + 1);
      expect(() => vegaByValuePanelSchema.parse(config)).toThrow();
    });
  });
});

describe('getLegacyVegaExceededLimitMessage', () => {
  test('names an HJSON spec over the length limit', () => {
    const spec = `// ${'x'.repeat(VEGA_MAX_SPEC_LENGTH)}`;
    expect(getLegacyVegaExceededLimitMessage(getSavedVis({ spec }))).toBe(
      `its HJSON spec has ${spec.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`
    );
  });

  test('does not limit the length of a JSON spec', () => {
    const spec = JSON.stringify({ description: 'x'.repeat(VEGA_MAX_SPEC_LENGTH) });
    expect(getLegacyVegaExceededLimitMessage(getSavedVis({ spec }))).toBeUndefined();
  });

  test('names more filters than the limit', () => {
    const filters = Array.from({ length: VEGA_MAX_FILTERS + 1 }, () => filter);
    expect(
      getLegacyVegaExceededLimitMessage(getSavedVis({ searchSource: { filter: filters } }))
    ).toBe(`it has ${VEGA_MAX_FILTERS + 1} filters, over the limit of ${VEGA_MAX_FILTERS}`);
  });

  test('returns undefined for content within the limits', () => {
    expect(getLegacyVegaExceededLimitMessage(getSavedVis())).toBeUndefined();
  });

  test('throws when the visualization has no spec', () => {
    expect(() => getLegacyVegaExceededLimitMessage({ ...getSavedVis(), params: {} })).toThrow(
      'Legacy Vega visualization is missing spec'
    );
  });
});

describe('getLegacyVegaReplacementPanel without a usable spec', () => {
  test('throws when the visualization has no spec', () => {
    expect(() =>
      getLegacyVegaReplacementPanel({
        savedVis: { ...getSavedVis(), params: {} },
        panelConfig: {},
      })
    ).toThrow('Legacy Vega visualization is missing spec');
  });

  test('replaces a panel with an empty spec so the vega panel shows the spec error in place', () => {
    const config = getLegacyVegaReplacementPanel({
      savedVis: { ...getSavedVis(), params: { spec: '' } },
      panelConfig: {},
    });
    expect(config.spec).toEqual({ format: 'hjson', value: '' });
    expect(vegaByValuePanelSchema.parse(config).spec).toEqual({ format: 'hjson', value: '' });
  });
});
