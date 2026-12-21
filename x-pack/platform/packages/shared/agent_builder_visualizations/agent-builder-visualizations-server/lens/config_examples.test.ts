/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SupportedChartType } from '@kbn/agent-builder-common/tools/tool_result';
import { chartTypeRegistry } from './chart_type_registry';
import { getConfigExamples } from './config_examples';
import { getEsqlDataSourceCarriers } from './graph_lens';

const withDataSource = (config: object): object => {
  const configWithDataSource = structuredClone(config);
  getEsqlDataSourceCarriers(configWithDataSource).forEach((carrier) => {
    carrier.data_source = { type: 'esql', query: 'FROM logs-* | STATS count = COUNT()' };
  });
  return configWithDataSource;
};

describe('Lens config examples', () => {
  const tables = getConfigExamples(SupportedChartType.Datatable).map(({ config }) => config);

  it('shows a capacity ratio as the only decoration, with a 0-1 gradient bar and auto color', () => {
    const plain = { column: expect.any(String) };
    const bar = {
      column: expect.any(String),
      format: expect.objectContaining({ type: 'percent' }),
      apply_color_to: 'progress_bar',
      color: { type: 'auto' },
      fill_mode: 'gradient',
      value_range: { type: 'custom', min: 0, max: 1 },
    };
    expect(tables).toContainEqual(
      expect.objectContaining({ rows: [plain], metrics: [plain, bar] })
    );
  });

  it('maps HTTP badges by class with a gray fallback', () => {
    const severity = (index: number) => ({ type: 'from_palette', palette: 'severity', index });
    const badge = expect.objectContaining({
      apply_color_to: 'badge',
      color: {
        mode: 'categorical',
        palette: 'severity',
        mapping: expect.arrayContaining([
          { values: expect.arrayContaining(['200', '204']), color: severity(0) },
          { values: expect.arrayContaining(['101', '302']), color: severity(1) },
          { values: expect.arrayContaining(['404', '429']), color: severity(3) },
          { values: expect.arrayContaining(['503', '504']), color: severity(4) },
        ]),
        unassigned: severity(5),
      },
    });
    expect(tables).toContainEqual(expect.objectContaining({ rows: [badge] }));
  });

  describe.each(Object.values(SupportedChartType))('%s', (chartType) => {
    const examples = getConfigExamples(chartType);

    it('has at least one example', () => {
      expect(examples.length).toBeGreaterThan(0);
    });

    it.each(examples)('"$label" is valid once the system injects the data source', ({ config }) => {
      expect(() => chartTypeRegistry[chartType].schema.parse(withDataSource(config))).not.toThrow();
    });

    it.each(examples)(
      '"$label" leaves out the data source and defaulted layer settings',
      ({ config }) => {
        const json = JSON.stringify(config);
        expect(json).not.toContain('data_source');
        expect(json).not.toContain('sampling');
        expect(json).not.toContain('ignore_global_filters');
      }
    );
  });
});
