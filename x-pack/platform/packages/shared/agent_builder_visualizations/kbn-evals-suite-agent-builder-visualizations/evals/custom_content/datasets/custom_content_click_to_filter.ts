/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderConverseAttachment } from '@kbn/evals';
import { CUSTOM_CONTENT_EMBEDDABLE_TYPE } from '@kbn/custom-content-common';
import {
  DASHBOARD_ATTACHMENT_TYPE,
  panelToVisualizationData,
} from '@kbn/agent-builder-dashboards-common';
import { VISUALIZATION_ATTACHMENT_TYPE } from '@kbn/agent-builder-visualizations-common';
import type { CustomContentDatasetExample } from '../../../src/custom_content/types';

const LOGS = 'kibana_sample_data_logs';
const TOP_HOSTS = `the top 10 hosts from ${LOGS} by request count`;
const MAKE_CLICKABLE =
  'Make each host a button that filters the dashboard by that host when clicked.';

const DASHBOARD_ID = 'hosts-dashboard';
const PANEL_ID = 'top-hosts';

/**
 * A panel as Add to chat sends it from a dashboard: the dashboard, with the host list of a panel
 * made without click to filter, and a copy of that panel linked to it. `hostColumn` and
 * `countColumn` are the names the query gives its columns.
 */
const addedToChat = ({
  query,
  hostColumn,
  countColumn,
}: {
  query: string;
  hostColumn: string;
  countColumn: string;
}): AgentBuilderConverseAttachment[] => {
  const panel = {
    type: CUSTOM_CONTENT_EMBEDDABLE_TYPE,
    config: {
      title: 'Top hosts',
      esql_query: [query],
      template: `<ul class="hosts">{% for row in rows %}<li><span>{{ row["${hostColumn}"].value }}</span> <span>{{ row["${countColumn}"].value }}</span></li>{% endfor %}</ul>`,
    },
  };
  const copy = panelToVisualizationData(panel, { title: 'Top hosts' });
  return [
    {
      id: DASHBOARD_ID,
      type: DASHBOARD_ATTACHMENT_TYPE,
      data: {
        title: 'Web traffic',
        time_range: { from: 'now-7d', to: 'now' },
        panels: [{ ...panel, id: PANEL_ID, grid: { x: 0, y: 0, w: 24, h: 12 } }],
      },
    },
    {
      id: `panel-${DASHBOARD_ID}-${PANEL_ID}`,
      type: VISUALIZATION_ATTACHMENT_TYPE,
      data: { ...copy, context: { dashboard_attachment_id: DASHBOARD_ID, panel_id: PANEL_ID } },
    },
  ];
};

/**
 * Click to filter, asked for the ways a user asks for it: in a new panel, as a follow-up in the same
 * chat, on a dashboard panel added to chat, and on a new dashboard, plus once not asked for, when it
 * must not appear. The second added panel has an alias on the host column, which still filters on the
 * field, so the template can add the buttons without a new query. The last case filters by a column
 * that the query computes.
 */
export const CUSTOM_CONTENT_CLICK_TO_FILTER_EXAMPLES: CustomContentDatasetExample[] = [
  {
    input: {
      question: `Create a custom panel with ${TOP_HOSTS}, as buttons. Clicking a host filters the dashboard by it.`,
    },
    output: { data: 'query', limit: 10, filtersOn: ['host'] },
    metadata: { useCase: 'click-to-filter-create', dataSource: 'logs' },
  },
  {
    input: {
      question: `Create a custom panel with ${TOP_HOSTS}.`,
      followUp: MAKE_CLICKABLE,
    },
    output: { data: 'query', limit: 10, filtersOn: ['host'] },
    metadata: { useCase: 'click-to-filter-follow-up', dataSource: 'logs' },
  },
  {
    input: {
      question: MAKE_CLICKABLE,
      attachments: addedToChat({
        query: `FROM ${LOGS} | STATS requests = COUNT(*) BY host.keyword | SORT requests DESC | LIMIT 10`,
        hostColumn: 'host.keyword',
        countColumn: 'requests',
      }),
    },
    output: { data: 'query', limit: 10, storedIn: 'dashboard', filtersOn: ['host'] },
    metadata: { useCase: 'click-to-filter-added-to-chat', dataSource: 'logs' },
  },
  {
    input: {
      question: MAKE_CLICKABLE,
      attachments: addedToChat({
        query: `FROM ${LOGS} | STATS \`Request Count\` = COUNT(*) BY \`Host Name\` = host.keyword | SORT \`Request Count\` DESC | LIMIT 10`,
        hostColumn: 'Host Name',
        countColumn: 'Request Count',
      }),
    },
    output: { data: 'query', limit: 10, storedIn: 'dashboard', filtersOn: ['host'] },
    metadata: { useCase: 'click-to-filter-added-to-chat-aliased-query', dataSource: 'logs' },
  },
  {
    input: {
      question: `Create a dashboard with a single custom panel with ${TOP_HOSTS}, as buttons. Clicking a host filters the dashboard by it.`,
    },
    output: { data: 'query', limit: 10, storedIn: 'dashboard', filtersOn: ['host'] },
    metadata: { useCase: 'click-to-filter-dashboard', dataSource: 'logs' },
  },
  {
    input: {
      question: `Create a custom panel with ${TOP_HOSTS}, as cards with a bar for the share of the requests.`,
    },
    output: { data: 'query', limit: 10, noFilter: true },
    metadata: { useCase: 'click-to-filter-not-asked', dataSource: 'logs' },
  },
  {
    input: {
      question: `Create a custom panel with the number of requests in ${LOGS} by size class (small under 2000 bytes, medium under 6000 bytes, large above), as buttons. Clicking a size class filters the dashboard by it.`,
    },
    output: { data: 'query', filtersOnComputed: true },
    metadata: { useCase: 'click-to-filter-computed-column', dataSource: 'logs' },
  },
];
