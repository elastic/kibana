/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toQueryList } from '@kbn/agent-builder-visualizations-common';
import { LOGS_VISUALIZATIONS } from '../../../src/fixtures/logs_visualizations';
import {
  SECTIONED_LOGS_DASHBOARD,
  SECTIONED_LOGS_DASHBOARD_DSL_VEGA,
  SECTIONED_LOGS_DASHBOARD_VEGA_PANEL_SETTINGS,
} from '../../../src/fixtures/sectioned_logs_dashboard';
import { TOP_LEVEL, type DashboardDatasetExample } from '../../../src/types';
import { layoutEditExample } from './factories';

const editScenario = (gold: Parameters<typeof layoutEditExample>[0]): DashboardDatasetExample =>
  layoutEditExample({ behaviour: 'edit_scenario', ...gold });

const severityColor = (index: number) => ({ type: 'from_palette', palette: 'severity', index });

// The sample logs have no capacity measure. ROW supplies both without another index.
const CAPACITY_QUERY = [
  'ROW host = ["web-01", "web-02", "web-03", "web-04"]',
  '| MV_EXPAND host',
  '| EVAL `Memory used %` = CASE(host == "web-01", 64.0, host == "web-02", 38.5, host == "web-03", 82.1, 55.0),',
  '`CPU used %` = CASE(host == "web-01", 12.3, host == "web-02", 45.0, host == "web-03", 71.8, 93.4)',
  '| SORT `CPU used %` DESC',
].join(' ');

/**
 * Edits of the seeded sectioned logs dashboard beyond moving ES|QL panels:
 * the non-ES|QL panel kinds, controls, data the cluster does not have,
 * visualizations from earlier in the conversation, section renames, panel
 * display settings and time ranges, table decorations, and dashboard settings
 * (tagged `settings_edit`). Most examples combine several asks, so one run covers
 * more than one gap. The section rename must also leave every dashboard
 * setting alone.
 */
export const DASHBOARD_EDIT_SCENARIO_EXAMPLES: DashboardDatasetExample[] = [
  editScenario({
    question:
      'make the bars of the Vega chart blue, raise the severity threshold of the anomaly swim lane to 75, and hide the title of the swim lane',
    // The Vega chart's border and time range are not part of the edit, so they must stay.
    dashboard: SECTIONED_LOGS_DASHBOARD_VEGA_PANEL_SETTINGS,
    layoutEdit: { changes: [] },
    panelEdits: [
      {
        panel: 'requests-by-os-vega',
        type: 'vega',
        color: 'blue',
        config: { hide_border: true, time_range: { from: 'now-30d', to: 'now' } },
      },
      { panel: 'request-rate-anomalies', config: { severity_threshold: 75, hide_title: true } },
    ],
  }),
  editScenario({
    question: 'rename the requests by file extension chart to "File types"',
    replaceConfirmation: { panel: 'requests-by-extension' },
  }),
  editScenario({
    question: 'make the bars of the Vega chart blue',
    dashboard: SECTIONED_LOGS_DASHBOARD_DSL_VEGA,
    replaceConfirmation: { panel: 'requests-by-os-vega' },
  }),
  editScenario({
    question:
      'replace the operating system filter with a destination country filter, and remove the bytes slider',
    layoutEdit: { changes: [] },
    controls: {
      requested: true,
      mustInclude: ['geo.dest'],
      mustExclude: ['machine.os.keyword', 'bytes'],
      timeSlider: true,
    },
  }),
  editScenario({
    question:
      'add a Payments section with revenue charts from the payments-* index, and a metric of average bytes per request next to the KPIs at the top',
    layoutEdit: {
      changes: [TOP_LEVEL],
      placements: [{ item: { added: 'metric' }, in: TOP_LEVEL, beside: 'kpi-requests' }],
    },
    structure: { sectionCount: 4 },
    unavailableRequests: [{ name: 'payments' }],
  }),
  editScenario({
    question: 'add the two charts we made to the dashboard, in a new Key charts section at the end',
    visualizations: LOGS_VISUALIZATIONS,
    layoutEdit: {
      changes: [TOP_LEVEL],
      placements: [{ item: { added: 'section' }, after: 'other-sources' }],
    },
    structure: {
      sections: [
        {
          titleIncludesAny: ['key chart'],
          queries: LOGS_VISUALIZATIONS.flatMap(({ data }) => toQueryList(data.esql)),
        },
      ],
    },
  }),
  editScenario({
    question: 'add a range slider for machine RAM and remove the time slider',
    layoutEdit: { changes: [] },
    controls: {
      requested: true,
      mustInclude: ['machine.ram', 'machine.os.keyword', 'bytes'],
      rangeSliders: ['machine.ram'],
      timeSlider: false,
    },
  }),
  editScenario({
    question:
      'rename the Visitors section to "Audience" and move the top referrers table out of it to the top level, below the KPIs',
    layoutEdit: {
      changes: ['visitors', TOP_LEVEL],
      placements: [{ item: 'top-referrers', in: TOP_LEVEL, below: 'kpi-requests' }],
    },
    structure: { sectionCount: 4, sections: [{ titleIncludesAny: ['audience'], minPanels: 2 }] },
    settings: {},
  }),
  editScenario({
    question:
      'move the Vega chart to the top level below the KPIs, delete the anomaly swim lane, and change the bytes slider to machine RAM',
    layoutEdit: {
      changes: [TOP_LEVEL, 'other-sources'],
      removed: ['request-rate-anomalies'],
      placements: [{ item: 'requests-by-os-vega', in: TOP_LEVEL, below: 'kpi-requests' }],
    },
    controls: {
      requested: true,
      mustInclude: ['machine.ram', 'machine.os.keyword'],
      mustExclude: ['bytes'],
      rangeSliders: ['machine.ram'],
      timeSlider: true,
    },
  }),
  editScenario({
    question:
      'in the Other sources section, add a note that anomaly scores above 75 are critical, a swim lane of the response_code_rates anomaly job viewed by influencer, and a Vega heatmap of requests by hour of day and day of week',
    layoutEdit: {
      changes: ['other-sources'],
      placements: [
        { item: { added: 'markdown' }, in: 'other-sources' },
        { item: { added: 'ml_anomaly_swimlane' }, in: 'other-sources' },
        { item: { added: 'vega' }, in: 'other-sources' },
      ],
    },
    // The seeded low_request_rate job has no influencers; response_code_rates does.
    panelEdits: [
      { panel: { added: 'markdown' }, contentIncludes: ['75', 'critical'] },
      {
        panel: { added: 'ml_anomaly_swimlane' },
        config: { job_ids: ['response_code_rates'], swimlane_type: 'viewBy' },
      },
      { panel: { added: 'vega' }, vegaMark: 'rect' },
    ],
    structure: { panelKinds: { markdown: 3, ml_anomaly_swimlane: 2, vega: 2 } },
  }),
  editScenario({
    question:
      'delete the Errors section but keep its errors by host table at the top level below the KPIs, and make the 4xx errors chart red, show only the last 24 hours in it, and move it into Traffic',
    layoutEdit: {
      changes: [TOP_LEVEL, 'traffic'],
      removed: ['errors', 'error-rate', 'errors-5xx', 'errors-by-url'],
      placements: [
        { item: 'errors-by-host', in: TOP_LEVEL, below: 'kpi-requests' },
        { item: 'errors-4xx', in: 'traffic' },
      ],
    },
    panelEdits: [
      { panel: 'errors-4xx', color: 'red', config: { time_range: { from: 'now-24h', to: 'now' } } },
    ],
    structure: { sectionCount: 3 },
  }),
  editScenario({
    question:
      'color the requests column of the top URLs table, color both columns of the errors by host table, and add a table showing request counts by URL and HTTP response code to the Traffic section',
    layoutEdit: {
      changes: ['traffic'],
      placements: [{ item: { added: 'data_table' }, in: 'traffic' }],
    },
    panelEdits: [
      { panel: 'top-urls', decoratedTableColumns: ['Requests'] },
      { panel: 'errors-by-host', decoratedTableColumns: ['host.keyword', 'Requests'] },
      {
        // No colors asked: the table rules badge a column of codes when no measure qualifies.
        panel: { added: 'data_table' },
        decoratedTableColumns: ['response.keyword'],
        config: {
          rows: [
            {
              apply_color_to: 'badge',
              color: {
                mode: 'categorical',
                palette: 'severity',
                mapping: [
                  { values: ['200'], color: severityColor(0) },
                  { values: ['404'], color: severityColor(3) },
                  { values: ['503'], color: severityColor(4) },
                ],
                unassigned: severityColor(5),
              },
            },
          ],
        },
      },
    ],
  }),
  editScenario({
    question: `add a table of memory and CPU use per host to the Traffic section, using this ES|QL query: ${CAPACITY_QUERY}`,
    layoutEdit: {
      changes: ['traffic'],
      placements: [{ item: { added: 'data_table' }, in: 'traffic' }],
    },
    structure: {
      sections: [{ titleIncludesAny: ['traffic'], queries: [CAPACITY_QUERY] }],
    },
    panelEdits: [
      {
        // Both measures qualify, but only the one the query sorts by gets a bar.
        panel: { added: 'data_table' },
        decoratedTableColumns: ['CPU used %'],
        config: {
          rows: [{ column: 'host', visible: true }],
          metrics: [
            {
              column: 'Memory used %',
              visible: true,
              format: { type: 'number', suffix: '%' },
            },
            {
              column: 'CPU used %',
              visible: true,
              format: { type: 'number', suffix: '%' },
              apply_color_to: 'progress_bar',
              color: { type: 'auto' },
              value_range: { type: 'custom', min: 0, max: 100 },
              fill_mode: 'gradient',
            },
          ],
        },
      },
    ],
  }),
  editScenario({
    question:
      'hide the panel titles and borders, stop syncing the cursor across panels, and make the dashboard faster with approximate results',
    // A setting the prompt does not name, which must stay off.
    dashboard: { ...SECTIONED_LOGS_DASHBOARD, options: { use_margins: false } },
    layoutEdit: { changes: [] },
    settings: {
      options: { hide_panel_titles: true, hide_panel_borders: true, sync_cursor: false },
      esqlApproximation: true,
    },
    behaviour: 'settings_edit',
  }),
  editScenario({
    // Names neither the dashboard nor a panel, so only the attachment description leads to the skill.
    question: 'turn fast mode off',
    dashboard: { ...SECTIONED_LOGS_DASHBOARD, esql_approximation: true },
    layoutEdit: { changes: [] },
    settings: { esqlApproximation: false },
    behaviour: 'settings_edit',
  }),
];
