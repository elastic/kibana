/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * This is a big file used for documenting/introspecting APIs. Always load it lazily!
 */

import { ControlValuesSource } from '@kbn/controls-constants';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';
import type { DashboardCreateResponseBody } from './create';
import type { DashboardReadResponseBody } from './read';
import type { DashboardSearchResponseBody } from './search';
import type { DashboardUpdateResponseBody } from './update';

const dashboardCreateDescription =
  'Creates a new dashboard and returns its ID, full state, and metadata.\n' +
  '\n' +
  'The only required field is `title`. A request with only a title creates an empty dashboard:\n' +
  '\n' +
  '```json\n' +
  '{\n' +
  '  "title": "My dashboard"\n' +
  '}\n' +
  '```\n';

const dashboardSearchCodeSamples = [
  {
    lang: 'cURL',
    label: 'Search dashboards',
    source:
      'curl -X GET "${KIBANA_URL}/api/dashboards?query=web+logs&per_page=10" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}"\n',
  },
  {
    lang: 'Console',
    label: 'Search dashboards',
    source: 'GET kbn:/api/dashboards?query=web+logs&per_page=10\n',
  },
  {
    lang: 'cURL',
    label: 'Filter by tag name',
    source:
      'curl -X GET "${KIBANA_URL}/api/dashboards?tag_names=Security&tag_names=Observability" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}"\n',
  },
  {
    lang: 'Console',
    label: 'Filter by tag name',
    source: 'GET kbn:/api/dashboards?tag_names=Security&tag_names=Observability\n',
  },
  {
    lang: 'cURL',
    label: 'Exclude by tag name',
    source:
      'curl -X GET "${KIBANA_URL}/api/dashboards?excluded_tag_names=Deprecated" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}"\n',
  },
  {
    lang: 'Console',
    label: 'Exclude by tag name',
    source: 'GET kbn:/api/dashboards?excluded_tag_names=Deprecated\n',
  },
];

const dashboardReadCodeSamples = [
  {
    lang: 'cURL',
    label: 'Get a dashboard',
    source:
      'curl -X GET "${KIBANA_URL}/api/dashboards/3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}"\n',
  },
  {
    lang: 'Console',
    label: 'Get a dashboard',
    source: 'GET kbn:/api/dashboards/3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b\n',
  },
  {
    lang: 'cURL',
    label: 'Get a dashboard with unsupported panels',
    source:
      'curl -X GET "${KIBANA_URL}/api/dashboards/edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}"\n',
  },
  {
    lang: 'Console',
    label: 'Get a dashboard with unsupported panels',
    source: 'GET kbn:/api/dashboards/edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b\n',
  },
];

const dashboardUpdateDescription =
  'Creates a new dashboard with the given ID if none exists, or replaces the complete state of an\n' +
  'existing one.\n' +
  '\n' +
  '> warn\n' +
  '> This is a full replacement. Any panels not included in the request body are permanently\n' +
  '> removed. To make targeted changes, retrieve the current state first with\n' +
  '> GET /api/dashboards/{id}, apply your changes, and submit the full updated object.\n' +
  '\n' +
  'You can optionally include `access_control.access_mode` to change the dashboard access mode.\n' +
  'If the authenticated user is not authorized to change access mode for the target dashboard,\n' +
  'the request returns a `403` response with a descriptive `message`.\n';

const dashboardDeleteCodeSamples = [
  {
    lang: 'cURL',
    label: 'Delete a dashboard - cURL',
    source:
      'curl -X DELETE "${KIBANA_URL}/api/dashboards/3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b" \\\n' +
      '  -H "Authorization: ApiKey ${API_KEY}" \\\n' +
      '  -H "kbn-xsrf: true"\n',
  },
  {
    lang: 'Console',
    label: 'Delete a dashboard - Console',
    source: 'DELETE kbn:/api/dashboards/3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b\n',
  },
];

const dashboardCreateRequestExamples = {
  createDashboard: {
    summary: 'Create a simple dashboard',
    value: {
      title: 'Web logs overview',
      panels: [
        {
          grid: {
            x: 0,
            y: 0,
            w: 24,
            h: 15,
          },
          type: 'markdown',
          config: {
            content:
              '## Web logs overview\n' +
              '\n' +
              '&nbsp;\n' +
              '\n' +
              'Created with the [Dashboards API](https://www.elastic.co/docs/api/kibana) using the Kibana sample web logs dataset (`kibana_sample_data_logs`). Contains:\n' +
              '- This markdown panel\n' +
              '- 2 metrics, showing request count and average response size\n' +
              '- A line chart based on an ES|QL query\n' +
              '\n' +
              '&nbsp;\n' +
              '\n' +
              '&nbsp;\n' +
              '\n' +
              '[Learn more about dashboards](https://www.elastic.co/docs/explore-analyze/dashboards)',
          },
        },
        {
          grid: {
            x: 24,
            y: 0,
            w: 12,
            h: 5,
          },
          type: 'vis',
          config: {
            type: 'metric',
            data_source: {
              type: 'data_view_spec',
              index_pattern: 'kibana_sample_data_logs',
              time_field: 'timestamp',
            },
            metrics: [
              {
                type: 'primary',
                operation: 'count',
              },
            ],
          },
        },
        {
          grid: {
            x: 36,
            y: 0,
            w: 12,
            h: 5,
          },
          type: 'vis',
          config: {
            type: 'metric',
            data_source: {
              type: 'data_view_spec',
              index_pattern: 'kibana_sample_data_logs',
              time_field: 'timestamp',
            },
            metrics: [
              {
                type: 'primary',
                operation: 'average',
                field: 'bytes',
              },
            ],
          },
        },
        {
          grid: {
            x: 24,
            y: 5,
            w: 24,
            h: 10,
          },
          type: 'vis',
          config: {
            type: 'xy',
            title: 'Requests over time',
            layers: [
              {
                type: 'line',
                data_source: {
                  type: 'esql',
                  query:
                    'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                },
                x: {
                  column: 't',
                },
                y: [
                  {
                    column: 'count',
                  },
                ],
              },
            ],
            axis: {
              x: {
                title: {
                  visible: false,
                },
              },
            },
          },
        },
      ],
    } satisfies Partial<DashboardState>,
  },
  createDashboardWithSectionsAndControls: {
    summary: 'Create a dashboard with sections and controls',
    description:
      'The **Response code** control in `pinned_panels` filters every panel on the dashboard. The **Operating system** control inside the **Key metrics** section filters only the panels in that section.\n',
    value: {
      title: 'Operations overview',
      time_range: {
        from: 'now-7d',
        to: 'now',
      },
      pinned_panels: [
        {
          type: 'options_list_control',
          width: 'medium',
          grow: true,
          config: {
            title: 'Response code',
            data_view_id: '90943e30-9a47-11e8-b64d-95841ca0b247',
            field_name: 'response.keyword',
            values_source: ControlValuesSource.FIELD,
            use_global_filters: true,
            ignore_validations: false,
            required: false,
            exclude: false,
            exists_selected: false,
            run_past_timeout: false,
            search_technique: 'prefix',
            selected_options: [],
            single_select: false,
            sort: {
              by: '_count',
              direction: 'desc',
            },
          },
        },
      ],
      panels: [
        {
          title: 'Key metrics',
          collapsed: false,
          grid: {
            y: 0,
          },
          panels: [
            {
              grid: {
                x: 0,
                y: 0,
                w: 24,
                h: 2,
              },
              type: 'options_list_control',
              config: {
                title: 'Operating system',
                data_view_id: '90943e30-9a47-11e8-b64d-95841ca0b247',
                field_name: 'machine.os.keyword',
                values_source: ControlValuesSource.FIELD,
                use_global_filters: true,
                ignore_validations: false,
                exclude: false,
                exists_selected: false,
                run_past_timeout: false,
                search_technique: 'prefix',
                selected_options: [],
                single_select: false,
                sort: {
                  by: '_count',
                  direction: 'desc',
                },
              },
            },
            {
              grid: {
                x: 0,
                y: 2,
                w: 12,
                h: 5,
              },
              type: 'vis',
              config: {
                type: 'metric',
                data_source: {
                  type: 'data_view_spec',
                  index_pattern: 'kibana_sample_data_logs',
                  time_field: 'timestamp',
                },
                metrics: [
                  {
                    type: 'primary',
                    operation: 'count',
                  },
                ],
              },
            },
            {
              grid: {
                x: 12,
                y: 2,
                w: 12,
                h: 5,
              },
              type: 'vis',
              config: {
                type: 'metric',
                data_source: {
                  type: 'data_view_spec',
                  index_pattern: 'kibana_sample_data_logs',
                  time_field: 'timestamp',
                },
                metrics: [
                  {
                    type: 'primary',
                    operation: 'average',
                    field: 'bytes',
                  },
                ],
              },
            },
          ],
        },
        {
          title: 'Traffic trends',
          collapsed: false,
          grid: {
            y: 8,
          },
          panels: [
            {
              grid: {
                x: 0,
                y: 0,
                w: 24,
                h: 10,
              },
              type: 'vis',
              config: {
                type: 'xy',
                title: 'Requests over time',
                layers: [
                  {
                    type: 'line',
                    data_source: {
                      type: 'data_view_spec',
                      index_pattern: 'kibana_sample_data_logs',
                      time_field: 'timestamp',
                    },
                    x: {
                      operation: 'date_histogram',
                      field: 'timestamp',
                    },
                    y: [
                      {
                        operation: 'count',
                      },
                    ],
                  },
                ],
                axis: {
                  x: {
                    title: {
                      visible: false,
                    },
                  },
                },
              },
            },
            {
              grid: {
                x: 24,
                y: 0,
                w: 24,
                h: 10,
              },
              type: 'vis',
              config: {
                type: 'xy',
                title: 'Requests over time (ES|QL)',
                layers: [
                  {
                    type: 'line',
                    data_source: {
                      type: 'esql',
                      query:
                        'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                    },
                    x: {
                      column: 't',
                    },
                    y: [
                      {
                        column: 'count',
                      },
                    ],
                  },
                ],
                axis: {
                  x: {
                    title: {
                      visible: false,
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    } satisfies Partial<DashboardState>,
  },
};

const dashboardUpdateRequestExamples = {
  updateDashboard: {
    summary: 'Update a dashboard',
    value: {
      title: 'Web logs overview',
      panels: [
        {
          grid: {
            x: 0,
            y: 0,
            w: 12,
            h: 5,
          },
          type: 'vis',
          config: {
            type: 'metric',
            data_source: {
              type: 'data_view_spec',
              index_pattern: 'kibana_sample_data_logs',
              time_field: 'timestamp',
            },
            metrics: [
              {
                type: 'primary',
                operation: 'count',
              },
            ],
          },
        },
        {
          grid: {
            x: 12,
            y: 0,
            w: 12,
            h: 5,
          },
          type: 'vis',
          config: {
            type: 'metric',
            data_source: {
              type: 'data_view_spec',
              index_pattern: 'kibana_sample_data_logs',
              time_field: 'timestamp',
            },
            metrics: [
              {
                type: 'primary',
                operation: 'average',
                field: 'bytes',
              },
            ],
          },
        },
        {
          grid: {
            x: 0,
            y: 8,
            w: 24,
            h: 10,
          },
          type: 'vis',
          config: {
            type: 'xy',
            title: 'Requests over time',
            layers: [
              {
                type: 'line',
                data_source: {
                  type: 'esql',
                  query:
                    'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                },
                x: {
                  column: 't',
                },
                y: [
                  {
                    column: 'count',
                  },
                ],
              },
            ],
            axis: {
              x: {
                title: {
                  visible: false,
                },
              },
            },
          },
        },
        {
          grid: {
            x: 24,
            y: 8,
            w: 12,
            h: 5,
          },
          type: 'vis',
          config: {
            type: 'metric',
            data_source: {
              type: 'data_view_spec',
              index_pattern: 'kibana_sample_data_logs',
              time_field: 'timestamp',
            },
            metrics: [
              {
                type: 'primary',
                operation: 'unique_count',
                field: 'clientip',
              },
            ],
          },
        },
      ],
    } satisfies Partial<DashboardState>,
  },
};

const dashboardCreateResponseExamples = {
  createDashboardResponse: {
    summary: 'Create dashboard response',
    description:
      'Response to creating a dashboard. Returns the generated ID, the full dashboard state in `data`, and metadata. Default option values are always returned even when not explicitly set in the request. Panel `id` values are generated automatically.\n',
    value: {
      id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
      data: {
        options: {
          hide_panel_titles: false,
          hide_panel_borders: false,
          use_margins: true,
          auto_apply_filters: true,
          sync_colors: false,
          sync_cursor: true,
          sync_tooltips: false,
        },
        panels: [
          {
            grid: {
              x: 0,
              y: 0,
              w: 24,
              h: 15,
            },
            config: {
              content: '## Web logs overview',
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000001',
            type: 'markdown',
          },
          {
            grid: {
              x: 24,
              y: 0,
              w: 12,
              h: 5,
            },
            config: {
              title: '',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'count',
                  empty_as_null: false,
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000002',
            type: 'vis',
          },
          {
            grid: {
              x: 36,
              y: 0,
              w: 12,
              h: 5,
            },
            config: {
              title: '',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'average',
                  field: 'bytes',
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000003',
            type: 'vis',
          },
          {
            grid: {
              x: 24,
              y: 5,
              w: 24,
              h: 10,
            },
            config: {
              title: 'Requests over time',
              type: 'xy',
              layers: [
                {
                  type: 'line',
                  data_source: {
                    type: 'esql',
                    query:
                      'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                  },
                  sampling: 1,
                  ignore_global_filters: false,
                  x: {
                    column: 't',
                  },
                  y: [
                    {
                      column: 'count',
                      axis_id: 'y',
                    },
                  ],
                },
              ],
              axis: {
                x: {
                  title: {
                    visible: false,
                  },
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'fit',
                    rounding: false,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                  scale: 'ordinal',
                },
                y: {
                  anchor: 'start',
                  title: {
                    visible: true,
                  },
                  scale: 'linear',
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'full',
                    rounding: true,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                },
              },
              styling: {
                overlays: {
                  partial_buckets: {
                    visible: false,
                  },
                  current_time_marker: {
                    visible: false,
                  },
                },
                interpolation: 'linear',
                points: {
                  visibility: 'auto',
                },
              },
              legend: {
                visibility: 'hidden',
                placement: 'outside',
                position: 'right',
                layout: {
                  type: 'grid',
                  truncate: {
                    max_lines: 1,
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000003',
            type: 'vis',
          },
        ],
        pinned_panels: [],
        access_control: {
          access_mode: 'write_restricted',
        },
        title: 'Web logs overview',
      },
      meta: {
        created_at: '2026-04-13T10:00:00.000Z',
        managed: false,
        updated_at: '2026-04-13T10:00:00.000Z',
        version: 'WzEwMiwxXQ==',
      },
    } satisfies DashboardCreateResponseBody,
  },
};

const dashboardCreateErrorResponseExamples = {
  unsupportedPanelTypeResponse: {
    summary: 'Unsupported panel type',
    description:
      'Response to a request that includes a panel type the API does not support yet, such as `map`. The `message` lists the panel types that the request accepts, and the path of the panel that failed. The list of accepted types depends on your deployment.\n',
    value: {
      statusCode: 400,
      error: 'Bad Request',
      message: JSON.stringify(
        [
          {
            code: 'invalid_union',
            errors: [
              [
                {
                  code: 'invalid_union',
                  errors: [],
                  note: 'No matching discriminator',
                  discriminator: 'type',
                  options: [
                  'ml_anomaly_charts',
                  'ml_anomaly_swimlane',
                  'apm_service_map',
                  'change_point_grid',
                  'aiops_change_point_chart',
                  'custom_content',
                  'discover_session',
                  'esql_control',
                  'field_stats_table',
                  'image',
                  'links',
                  'aiops_log_rate_analysis',
                  'markdown',
                  'options_list_control',
                  'aiops_pattern_analysis',
                  'range_slider_control',
                  'ml_single_metric_viewer',
                  'slo_alerts',
                  'slo_burn_rate',
                  'slo_error_budget',
                  'slo_overview',
                  'synthetics_monitors',
                  'synthetics_stats_overview',
                  'time_slider_control',
                  'vega',
                  'vis',
                  ],
                  path: ['type'],
                  message:
                    "Invalid discriminator value. Expected 'ml_anomaly_charts' | 'ml_anomaly_swimlane' | 'apm_service_map' | 'change_point_grid' | 'aiops_change_point_chart' | 'custom_content' | 'discover_session' | 'esql_control' | 'field_stats_table' | 'image' | 'links' | 'aiops_log_rate_analysis' | 'markdown' | 'options_list_control' | 'aiops_pattern_analysis' | 'range_slider_control' | 'ml_single_metric_viewer' | 'slo_alerts' | 'slo_burn_rate' | 'slo_error_budget' | 'slo_overview' | 'synthetics_monitors' | 'synthetics_stats_overview' | 'time_slider_control' | 'vega' | 'vis'",
                },
              ],
              [
                {
                  expected: 'string',
                  code: 'invalid_type',
                  path: ['title'],
                  message: 'Invalid input: expected string, received undefined',
                },
                {
                  code: 'unrecognized_keys',
                  keys: ['x', 'w', 'h'],
                  path: ['grid'],
                  message: 'Unrecognized keys: "x", "w", "h"',
                },
                {
                  code: 'unrecognized_keys',
                  keys: ['type', 'config'],
                  path: [],
                  message: 'Unrecognized keys: "type", "config"',
                },
              ],
            ],
            path: ['panels', 0],
            message: 'Invalid input',
          },
        ],
        null,
        2
      ),
    },
  },
};

const dashboardSearchResponseExamples = {
  searchByQueryResponse: {
    summary: 'Search dashboards',
    description:
      'Paginated list of the dashboards that match `web logs` in their title or description. Each item includes the ID, a subset of dashboard state fields (`title`, and `description`, `tags`, and `time_range` when set), and metadata. Full panel content is not included. To get it, use the GET endpoint with the dashboard ID.\n',
    value: {
      data: [
        {
          id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
          data: {
            title: 'Web logs overview',
          },
          meta: {
            created_at: '2026-04-13T10:00:00.000Z',
            managed: false,
            updated_at: '2026-04-13T10:00:00.000Z',
            version: 'WzEwMiwxXQ==',
          },
        },
        {
          id: '7f2a1c40-e83b-11ef-a641-7d5b3f9e1c2a',
          data: {
            description: 'Response codes and traffic trends from the sample web logs.',
            time_range: {
              from: 'now-7d',
              to: 'now',
            },
            title: 'Operations overview',
          },
          meta: {
            created_at: '2026-04-12T08:00:00.000Z',
            managed: false,
            updated_at: '2026-04-12T14:22:00.000Z',
            version: 'WzEwMSwxXQ==',
          },
        },
      ],
      meta: {
        page: 1,
        per_page: 10,
        total: 2,
      },
    } satisfies DashboardSearchResponseBody,
  },
  searchByTagNameResponse: {
    summary: 'Filter by tag name',
    description:
      'Dashboards that have at least one of the requested tags (`Security` or `Observability`). The `tags` field lists tag IDs, not tag names.\n',
    value: {
      data: [
        {
          id: '5d9e2b70-f14c-11ef-8c3a-1b6e4d7f2a90',
          data: {
            tags: ['b4f1c2d0-a83e-11ef-9e21-6c2d5a7b3f10'],
            title: 'Security alerts overview',
          },
          meta: {
            created_at: '2026-04-10T09:30:00.000Z',
            managed: false,
            updated_at: '2026-04-11T16:05:00.000Z',
            version: 'WzEwMCwxXQ==',
          },
        },
        {
          id: '9a3f6e20-f22d-11ef-b7d4-3e8c1a5f6b72',
          data: {
            tags: ['c8e2d3a1-a83e-11ef-9e21-6c2d5a7b3f10'],
            title: 'Host metrics',
          },
          meta: {
            created_at: '2026-04-09T11:00:00.000Z',
            managed: false,
            updated_at: '2026-04-09T11:00:00.000Z',
            version: 'Wzk5LDFd',
          },
        },
      ],
      meta: {
        page: 1,
        per_page: 20,
        total: 2,
      },
    } satisfies DashboardSearchResponseBody,
  },
  searchExcludingTagNameResponse: {
    summary: 'Exclude by tag name',
    description:
      'Dashboards that do not have the `Deprecated` tag, including dashboards without tags.\n',
    value: {
      data: [
        {
          id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
          data: {
            title: 'Web logs overview',
          },
          meta: {
            created_at: '2026-04-13T10:00:00.000Z',
            managed: false,
            updated_at: '2026-04-13T10:00:00.000Z',
            version: 'WzEwMiwxXQ==',
          },
        },
        {
          id: '9a3f6e20-f22d-11ef-b7d4-3e8c1a5f6b72',
          data: {
            tags: ['c8e2d3a1-a83e-11ef-9e21-6c2d5a7b3f10'],
            title: 'Host metrics',
          },
          meta: {
            created_at: '2026-04-09T11:00:00.000Z',
            managed: false,
            updated_at: '2026-04-09T11:00:00.000Z',
            version: 'Wzk5LDFd',
          },
        },
      ],
      meta: {
        page: 1,
        per_page: 20,
        total: 2,
      },
    } satisfies DashboardSearchResponseBody,
  },
};

const dashboardReadResponseExamples = {
  getDashboardResponse: {
    summary: 'Get a dashboard',
    description: 'The full dashboard state including all panels, options, and metadata.\n',
    value: {
      id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
      data: {
        options: {
          hide_panel_titles: false,
          hide_panel_borders: false,
          use_margins: true,
          auto_apply_filters: true,
          sync_colors: false,
          sync_cursor: true,
          sync_tooltips: false,
        },
        title: 'Web logs overview',
        panels: [
          {
            grid: {
              x: 0,
              y: 0,
              w: 12,
              h: 8,
            },
            config: {
              title: 'Total requests',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'count',
                  empty_as_null: false,
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000001',
            type: 'vis',
          },
          {
            grid: {
              x: 12,
              y: 0,
              w: 12,
              h: 8,
            },
            config: {
              title: 'Average response size',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'average',
                  field: 'bytes',
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000002',
            type: 'vis',
          },
          {
            grid: {
              x: 0,
              y: 15,
              w: 24,
              h: 10,
            },
            config: {
              title: 'Requests over time',
              type: 'xy',
              layers: [
                {
                  type: 'line',
                  data_source: {
                    type: 'esql',
                    query:
                      'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                  },
                  sampling: 1,
                  ignore_global_filters: false,
                  x: {
                    column: 't',
                  },
                  y: [
                    {
                      column: 'count',
                      axis_id: 'y',
                    },
                  ],
                },
              ],
              axis: {
                x: {
                  title: {
                    visible: false,
                  },
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'fit',
                    rounding: false,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                  scale: 'ordinal',
                },
                y: {
                  anchor: 'start',
                  title: {
                    visible: true,
                  },
                  scale: 'linear',
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'full',
                    rounding: true,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                },
              },
              styling: {
                overlays: {
                  partial_buckets: {
                    visible: false,
                  },
                  current_time_marker: {
                    visible: false,
                  },
                },
                interpolation: 'linear',
                points: {
                  visibility: 'auto',
                },
              },
              legend: {
                visibility: 'hidden',
                placement: 'outside',
                position: 'right',
                layout: {
                  type: 'grid',
                  truncate: {
                    max_lines: 1,
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000003',
            type: 'vis',
          },
        ],
        pinned_panels: [],
      },
      meta: {
        created_at: '2026-04-13T10:00:00.000Z',
        managed: false,
        updated_at: '2026-04-13T10:00:00.000Z',
        version: 'WzEwMiwxXQ==',
      },
    } satisfies DashboardReadResponseBody,
  },
  getDashboardWithWarningsResponse: {
    summary: 'Get a dashboard with unsupported panels',
    description:
      'A dashboard that has panels the API does not support yet, such as maps and legacy visualizations. The response leaves these panels out of `panels` and lists each one in `warnings` with its type and original configuration. The dashboard itself keeps them. If you use this `data` as the body of a PUT request, the dashboard loses them. To keep the example short, it shows only one of the dashboard's other panels.\n',
    value: {
      id: 'edf84fe0-e1a0-11e7-b6d5-4dc382ef7f5b',
      data: {
        description: "Analyze mock web traffic log data for Elastic's website",
        options: {
          auto_apply_filters: true,
          hide_panel_titles: false,
          hide_panel_borders: false,
          use_margins: true,
          sync_colors: false,
          sync_tooltips: false,
          sync_cursor: true,
        },
        tags: [],
        time_range: {
          from: 'now-7d/d',
          to: 'now',
        },
        title: '[Logs] Web Traffic',
        panels: [
          {
            grid: {
              x: 24,
              y: 0,
              w: 12,
              h: 7,
            },
            config: {
              type: 'metric',
              title: '',
              sampling: 1,
              ignore_global_filters: false,
              data_source: {
                type: 'esql',
                query:
                  'FROM kibana_sample_data_logs | STATS COUNT(*) | RENAME `COUNT(*)` as `Visits`',
              },
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    alignment: 'right',
                    sizing: 'auto',
                  },
                },
              },
              metrics: [
                {
                  column: 'Visits',
                  type: 'primary',
                  color: {
                    type: 'auto',
                  },
                },
              ],
            },
            id: 'bb94016e-f4a6-49ca-87a9-296a2869d570',
            type: 'vis',
          },
        ],
        pinned_panels: [],
      },
      meta: {
        created_at: '2026-04-13T10:00:00.000Z',
        managed: false,
        updated_at: '2026-04-13T10:00:00.000Z',
        version: 'WzEwMywxXQ==',
      },
      warnings: [
        {
          type: 'dropped_panel',
          message:
            'Panel schema not available for panel type: map. Panels without schemas are not supported by dashboard REST endpoints',
          panel_type: 'map',
          panel_config: {
            isLayerTOCOpen: false,
            hiddenLayers: [],
            mapCenter: {
              lat: 42.27716,
              lon: -79.65993,
              zoom: 4.33,
            },
            openTOCDetails: [],
            mapBuffer: {
              minLon: -101.25,
              minLat: 31.95216,
              maxLon: -56.25,
              maxLat: 48.9225,
            },
            savedObjectId: 'de71f4f0-1902-11e9-919b-ffe5949a18d2',
          },
        },
        {
          type: 'dropped_panel',
          message:
            'Panel schema not available for panel type: legacy_vis. Panels without schemas are not supported by dashboard REST endpoints',
          panel_type: 'legacy_vis',
          panel_config: {
            savedObjectId: '7cbd2350-2223-11e8-b802-5bcf64c2cfb4',
          },
        },
      ],
    } satisfies DashboardReadResponseBody,
  },
};

const dashboardUpdateResponseExamples = {
  updateDashboardResponse: {
    summary: 'Update dashboard response',
    description:
      'The complete updated dashboard state after a full replacement. Note that `meta.created_at` is not returned in update responses - use the GET endpoint to retrieve it.\n',
    value: {
      id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
      data: {
        options: {
          hide_panel_titles: false,
          hide_panel_borders: false,
          use_margins: true,
          auto_apply_filters: true,
          sync_colors: false,
          sync_cursor: true,
          sync_tooltips: false,
        },
        panels: [
          {
            grid: {
              x: 0,
              y: 0,
              w: 24,
              h: 15,
            },
            config: {
              content:
                '## Web logs overview\n' +
                '\n' +
                '&nbsp;\n' +
                '\n' +
                'Created with the [Dashboards API](https://www.elastic.co/docs/api/kibana) using the Kibana sample web logs dataset (`kibana_sample_data_logs`). Contains:\n' +
                '- This markdown panel\n' +
                '- 2 metrics, showing request count and average response size\n' +
                '- A line chart based on an ES|QL query\n' +
                '\n' +
                '&nbsp;\n' +
                '\n' +
                '&nbsp;\n' +
                '\n' +
                '[Learn more about dashboards](https://www.elastic.co/docs/explore-analyze/dashboards)',
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000001',
            type: 'markdown',
          },
          {
            grid: {
              x: 24,
              y: 0,
              w: 12,
              h: 5,
            },
            config: {
              title: '',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'count',
                  empty_as_null: false,
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000002',
            type: 'vis',
          },
          {
            grid: {
              x: 36,
              y: 0,
              w: 12,
              h: 5,
            },
            config: {
              title: '',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'average',
                  field: 'bytes',
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000003',
            type: 'vis',
          },
          {
            grid: {
              x: 24,
              y: 5,
              w: 24,
              h: 10,
            },
            config: {
              title: 'Requests over time',
              type: 'xy',
              layers: [
                {
                  type: 'line',
                  data_source: {
                    type: 'esql',
                    query:
                      'FROM kibana_sample_data_logs | STATS count = COUNT() BY t = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
                  },
                  sampling: 1,
                  ignore_global_filters: false,
                  x: {
                    column: 't',
                  },
                  y: [
                    {
                      column: 'count',
                      axis_id: 'y',
                    },
                  ],
                },
              ],
              axis: {
                x: {
                  title: {
                    visible: false,
                  },
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'fit',
                    rounding: false,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                  scale: 'ordinal',
                },
                y: {
                  anchor: 'start',
                  title: {
                    visible: true,
                  },
                  scale: 'linear',
                  ticks: {
                    visible: true,
                  },
                  grid: {
                    visible: true,
                  },
                  domain: {
                    type: 'full',
                    rounding: true,
                  },
                  labels: {
                    orientation: 'horizontal',
                  },
                },
              },
              styling: {
                overlays: {
                  partial_buckets: {
                    visible: false,
                  },
                  current_time_marker: {
                    visible: false,
                  },
                },
                interpolation: 'linear',
                points: {
                  visibility: 'auto',
                },
              },
              legend: {
                visibility: 'hidden',
                placement: 'outside',
                position: 'right',
                layout: {
                  type: 'grid',
                  truncate: {
                    max_lines: 1,
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000003',
            type: 'vis',
          },
          {
            grid: {
              x: 24,
              y: 8,
              w: 24,
              h: 10,
            },
            config: {
              title: 'Unique visitors',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'unique_count',
                  field: 'clientip',
                  empty_as_null: false,
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000004',
            type: 'vis',
          },
        ],
        pinned_panels: [],
        title: 'Web logs overview',
      },
      meta: {
        managed: false,
        updated_at: '2026-04-13T11:00:00.000Z',
        version: 'WzEwMywxXQ==',
      },
    } satisfies DashboardUpdateResponseBody,
  },
};

const dashboardUpdateCreatedResponseExamples = {
  createDashboardResponse: {
    summary: 'Create dashboard response (PUT)',
    description:
      'Response when PUT creates a new dashboard (no existing dashboard with the given ID). Returns the generated state and metadata. Default option values are always returned even when not explicitly set in the request.\n',
    value: {
      id: '3c4b8e10-d57a-11ef-9a52-4f3c2a8d0e1b',
      data: {
        options: {
          hide_panel_titles: false,
          hide_panel_borders: false,
          use_margins: true,
          auto_apply_filters: true,
          sync_colors: false,
          sync_cursor: true,
          sync_tooltips: false,
        },
        panels: [
          {
            grid: {
              x: 0,
              y: 0,
              w: 12,
              h: 5,
            },
            config: {
              title: '',
              data_source: {
                type: 'data_view_spec',
                index_pattern: 'kibana_sample_data_logs',
                time_field: 'timestamp',
              },
              type: 'metric',
              sampling: 1,
              ignore_global_filters: false,
              metrics: [
                {
                  type: 'primary',
                  operation: 'count',
                  empty_as_null: false,
                },
              ],
              styling: {
                primary: {
                  position: 'bottom',
                  labels: {
                    alignment: 'left',
                  },
                  value: {
                    sizing: 'auto',
                    alignment: 'right',
                  },
                },
              },
            },
            id: 'a1b2c3d4-0001-4000-8000-000000000001',
            type: 'vis',
          },
        ],
        pinned_panels: [],
        title: 'Web logs overview',
      },
      meta: {
        created_at: '2026-04-13T10:00:00.000Z',
        managed: false,
        updated_at: '2026-04-13T10:00:00.000Z',
        version: 'WzEwMiwxXQ==',
      },
    } satisfies DashboardUpdateResponseBody,
  },
};

export const createDashboardOASOperationObject = {
  description: dashboardCreateDescription,
  requestBody: {
    content: {
      'application/json': {
        examples: dashboardCreateRequestExamples,
      },
    },
  },
  responses: {
    201: {
      content: {
        'application/json': {
          examples: dashboardCreateResponseExamples,
        },
      },
    },
    400: {
      content: {
        'application/json': {
          examples: dashboardCreateErrorResponseExamples,
        },
      },
    },
  },
};

export const searchDashboardOASOperationObject = {
  'x-codeSamples': dashboardSearchCodeSamples,
  responses: {
    200: {
      content: {
        'application/json': {
          examples: dashboardSearchResponseExamples,
        },
      },
    },
  },
};

export const readDashboardOASOperationObject = {
  'x-codeSamples': dashboardReadCodeSamples,
  responses: {
    200: {
      content: {
        'application/json': {
          examples: dashboardReadResponseExamples,
        },
      },
    },
  },
};

export const updateDashboardOASOperationObject = {
  description: dashboardUpdateDescription,
  requestBody: {
    content: {
      'application/json': {
        examples: dashboardUpdateRequestExamples,
      },
    },
  },
  responses: {
    200: {
      content: {
        'application/json': {
          examples: dashboardUpdateResponseExamples,
        },
      },
    },
    201: {
      content: {
        'application/json': {
          examples: dashboardUpdateCreatedResponseExamples,
        },
      },
    },
  },
};

export const deleteDashboardOASOperationObject = {
  'x-codeSamples': dashboardDeleteCodeSamples,
};
