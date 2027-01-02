/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DashboardFileName } from './dashboard_catalog';
import { loadDashboardFile } from './dashboard_catalog';

interface LensColumn {
  columnId: string;
  fieldName: string;
  label?: string;
  meta: { type: string };
  params?: unknown;
}

interface LensPanel {
  panelIndex: string;
  title: string;
  gridData: { x: number; y: number; w: number; h: number; i: string };
  embeddableConfig: {
    description?: string;
    attributes: {
      visualizationType: string;
      state: {
        visualization: unknown;
        query: { esql: string };
        datasourceStates: { textBased: { layers: Record<string, { columns: LensColumn[] }> } };
      };
    };
  };
}

const EDOT_DASHBOARDS = ['otel_native-edot-dotnet', 'otel_native-edot-dotnet-netfx'] as const;
const OTEL_OTHER_DASHBOARDS = [
  'otel_native-otel_other-dotnet',
  'otel_native-otel_other-dotnet-netfx',
] as const;

// The two SDK variants of a runtime share every panel: TS + RATE handles delta and
// cumulative counters alike.
const SDK_PAIRS: Array<[DashboardFileName, DashboardFileName]> = [
  ['otel_native-edot-dotnet', 'otel_native-otel_other-dotnet'],
  ['otel_native-edot-dotnet-netfx', 'otel_native-otel_other-dotnet-netfx'],
];

// Monotonic sums (counters), charted as rates.
const COUNTER_FIELDS = [
  'dotnet.process.cpu.time',
  'dotnet.gc.heap.total_allocated',
  'dotnet.gc.collections',
  'dotnet.gc.pause.time',
  'dotnet.thread_pool.work_item.count',
  'dotnet.monitor.lock_contentions',
  'dotnet.exceptions',
  'dotnet.jit.compilation.time',
  'dotnet.jit.compiled_methods',
  'process.cpu.time',
  'process.runtime.dotnet.gc.collections.count',
  'process.runtime.dotnet.exceptions.count',
] as const;

const referencesField = (esql: string, field: string) =>
  new RegExp(`(?<![\\w.])${field.replaceAll('.', '\\.')}(?![\\w.])`).test(esql);

const loadPanels = async (fileName: DashboardFileName): Promise<LensPanel[]> => {
  const dashboard = await loadDashboardFile(fileName);
  if (!dashboard) {
    throw new Error(`Dashboard ${fileName} is not in the catalog`);
  }
  const { attributes } = JSON.parse(JSON.stringify(dashboard)) as {
    attributes: { panelsJSON: string };
  };
  return JSON.parse(attributes.panelsJSON);
};

const layoutOf = (panels: LensPanel[]) =>
  panels.map(({ panelIndex, title, gridData, embeddableConfig }) => ({
    panelIndex,
    title,
    gridData,
    visualizationType: embeddableConfig.attributes.visualizationType,
    visualization: embeddableConfig.attributes.state.visualization,
    columns: Object.values(embeddableConfig.attributes.state.datasourceStates.textBased.layers).map(
      ({ columns }) => columns
    ),
  }));

const esqlOf = ({ embeddableConfig }: LensPanel) => embeddableConfig.attributes.state.query.esql;

describe('OTel native .NET dashboards', () => {
  it.each(SDK_PAIRS)('%s and %s share the same panels and queries', async (edot, otelOther) => {
    const [edotPanels, otelOtherPanels] = await Promise.all([
      loadPanels(edot),
      loadPanels(otelOther),
    ]);

    expect(layoutOf(edotPanels)).toEqual(layoutOf(otelOtherPanels));
    expect(edotPanels.map(esqlOf)).toEqual(otelOtherPanels.map(esqlOf));
  });

  it.each([...EDOT_DASHBOARDS, ...OTEL_OTHER_DASHBOARDS])(
    '%s describes every panel, naming the metric it reads',
    async (fileName) => {
      const panels = await loadPanels(fileName);

      for (const { title, embeddableConfig } of panels) {
        const description = embeddableConfig.description ?? '';
        expect({ title, hasDescription: description.length > 0 }).toEqual({
          title,
          hasDescription: true,
        });
      }
      const timeSeriesDescriptions = panels
        .filter(({ embeddableConfig }) => embeddableConfig.attributes.visualizationType === 'lnsXY')
        .map(({ embeddableConfig }) => embeddableConfig.description);
      for (const description of timeSeriesDescriptions) {
        expect(description).toMatch(/Metrics?: \S+/);
      }
    }
  );

  it.each([...EDOT_DASHBOARDS, ...OTEL_OTHER_DASHBOARDS])(
    '%s time series panels bucket by the time picker on the index placeholder',
    async (fileName) => {
      const panels = await loadPanels(fileName);
      const timeSeriesPanels = panels.filter(
        ({ embeddableConfig }) => embeddableConfig.attributes.visualizationType === 'lnsXY'
      );

      expect(timeSeriesPanels.length).toBeGreaterThan(0);
      for (const panel of timeSeriesPanels) {
        const esql = esqlOf(panel);
        expect(esql).toContain('{{indexPattern}}');
        if (esql.startsWith('TS ')) {
          expect(esql).toContain('BY @timestamp = TBUCKET(100, ?_tstart, ?_tend)');
        } else {
          // Gauges are at least one export interval wide, so instances exporting a few
          // seconds apart share buckets.
          expect(esql).toMatch(/GREATEST\(TO_LONG\(60000\),/);
          expect(esql).toContain('BY @timestamp = time_bucket');
        }
      }
    }
  );

  it.each([...EDOT_DASHBOARDS, ...OTEL_OTHER_DASHBOARDS])(
    '%s charts counters with TS + RATE, which handles delta and cumulative temporality',
    async (fileName) => {
      const queries = (await loadPanels(fileName)).map(esqlOf);
      const counterQueries = queries.filter((esql) =>
        COUNTER_FIELDS.some((field) => referencesField(esql, field))
      );

      expect(counterQueries.length).toBeGreaterThan(0);
      for (const esql of counterQueries) {
        expect(esql).toMatch(/^TS \{\{indexPattern\}\}\n/);
        expect(esql).toContain('SUM(RATE(');
        // No per-SDK interval arithmetic or type conversion.
        expect(esql).not.toContain('start_timestamp');
        expect(esql).not.toContain('TO_DOUBLE');
      }
      // Gauges and the overview table do not use TS or RATE.
      for (const esql of queries.filter((query) => !counterQueries.includes(query))) {
        expect(esql).not.toMatch(/^TS |RATE\(/);
      }
    }
  );

  // error.type is unbounded, unlike cpu.mode and the heap generations.
  it.each(['otel_native-edot-dotnet', 'otel_native-otel_other-dotnet'] as const)(
    '%s charts the ten most frequent exception types, folds the rest into Other and sets a row limit',
    async (fileName) => {
      const byType = (await loadPanels(fileName)).find(
        ({ title }) => title === 'Exceptions by Type (per Minute)'
      );
      const esql = byType ? esqlOf(byType) : '';

      expect(esql).toContain('MV_SLICE(MV_SORT(rank_keys, "DESC"), 0, 9)');
      expect(esql).toContain('CASE(is_other, "Other", error.type)');
      expect(esql).toContain('| KEEP @timestamp, error.type, exceptions\n');
      expect(esql).toMatch(/\n\| LIMIT \d+$/);
    }
  );
});
