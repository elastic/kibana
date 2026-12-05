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

// The two SDK variants of a runtime must only differ in how counters become rates.
const SDK_PAIRS: Array<[DashboardFileName, DashboardFileName]> = [
  ['otel_native-edot-dotnet', 'otel_native-otel_other-dotnet'],
  ['otel_native-edot-dotnet-netfx', 'otel_native-otel_other-dotnet-netfx'],
];

// Panels that turn counters into rates, identified by their titles.
const RATE_PANEL_TITLE = /per Minute|Bytes\/sec|% of/;

// Monotonic sums, mapped as gauges for delta and as counters for cumulative temporality.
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

// Column labels are allowed to differ (a count under delta is a rate under cumulative).
const layoutOf = (panels: LensPanel[]) =>
  panels.map(({ panelIndex, title, gridData, embeddableConfig }) => ({
    panelIndex,
    title,
    gridData,
    visualizationType: embeddableConfig.attributes.visualizationType,
    visualization: embeddableConfig.attributes.state.visualization,
    columns: Object.values(embeddableConfig.attributes.state.datasourceStates.textBased.layers).map(
      ({ columns }) => columns.map(({ label, ...column }) => column)
    ),
  }));

const esqlOf = ({ embeddableConfig }: LensPanel) => embeddableConfig.attributes.state.query.esql;

describe('OTel native .NET dashboards', () => {
  it.each(SDK_PAIRS)('%s and %s share the same panel layout', async (edot, otelOther) => {
    const [edotPanels, otelOtherPanels] = await Promise.all([
      loadPanels(edot),
      loadPanels(otelOther),
    ]);

    expect(layoutOf(edotPanels)).toEqual(layoutOf(otelOtherPanels));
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
        // At least one export interval wide (two for cumulative rates), so instances
        // exporting a few seconds apart share buckets.
        expect(esql).toMatch(/GREATEST\(TO_LONG\((60000|120000)\),/);
        // Delta rates are bucketed by the bucket their interval overlaps (bucket_start).
        expect(esql).toMatch(/BY @timestamp = (time_bucket|TO_DATETIME\(bucket_start\))/);
      }
    }
  );

  it.each([...EDOT_DASHBOARDS, ...OTEL_OTHER_DASHBOARDS])(
    '%s converts counters before any other use, so mixed gauge and counter mappings resolve',
    async (fileName) => {
      const panels = await loadPanels(fileName);
      const counterQueries = panels
        .map(esqlOf)
        .filter((esql) => COUNTER_FIELDS.some((field) => referencesField(esql, field)));

      expect(counterQueries.length).toBeGreaterThan(0);
      for (const esql of counterQueries) {
        const [, firstStep] = esql.split('\n');
        for (const field of COUNTER_FIELDS.filter((counter) => referencesField(esql, counter))) {
          expect(firstStep).toContain(`${field} = TO_DOUBLE(${field})`);
        }
      }
    }
  );

  it.each(EDOT_DASHBOARDS)(
    '%s derives delta rates from start_timestamp instead of a fixed export interval',
    async (fileName) => {
      const panels = await loadPanels(fileName);
      const ratePanels = panels.filter(({ title }) => RATE_PANEL_TITLE.test(title));

      expect(ratePanels.length).toBeGreaterThan(0);
      for (const panel of ratePanels) {
        const esql = esqlOf(panel);
        expect(esql).toContain('start_timestamp');
        expect(esql).not.toMatch(/\/ 60\b/);
        // Each delta is shared out over the buckets its interval touches, so it is not
        // all counted in the bucket of its end timestamp.
        expect(esql).toContain('| MV_EXPAND bucket_start');
        expect(esql).toContain('overlap_ms');
      }
      for (const panel of panels) {
        expect(esqlOf(panel)).not.toMatch(/^TS |RATE\(/);
      }
    }
  );

  it.each(OTEL_OTHER_DASHBOARDS)(
    '%s derives cumulative counter rates from the increase since the previous bucket',
    async (fileName) => {
      const panels = await loadPanels(fileName);
      const ratePanels = panels.filter(({ title }) => RATE_PANEL_TITLE.test(title));

      expect(ratePanels.length).toBeGreaterThan(0);
      for (const panel of ratePanels) {
        const esql = esqlOf(panel);
        expect(esql).toContain('GREATEST(TO_LONG(120000),');
        // Each bucket is measured from the previous bucket's last export, so increases
        // between two buckets are not lost.
        expect(esql).toContain('| MV_EXPAND target');
        expect(esql).toContain('end_total - COALESCE(prev_total, own_total)');
        // One series per process lifetime, so restarts are not read as counter resets.
        expect(esql).toContain('service.instance.id, start_timestamp');
      }
      for (const panel of panels) {
        const esql = esqlOf(panel);
        // RATE(x, window) is wrong once the bucket is wider than the window.
        expect(esql).not.toMatch(/^TS |RATE\(/);
        // Delta interval arithmetic does not apply to cumulative counters.
        expect(esql).not.toContain('TO_DATETIME(start_timestamp)');
      }
    }
  );
});
