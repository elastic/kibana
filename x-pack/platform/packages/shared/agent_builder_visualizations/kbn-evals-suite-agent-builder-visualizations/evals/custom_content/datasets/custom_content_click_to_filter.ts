/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CustomContentDatasetExample } from '../../../src/custom_content/types';

const LOGS = 'kibana_sample_data_logs';
const TOP_HOSTS = `the top 10 hosts from ${LOGS} by request count`;
const MAKE_CLICKABLE =
  'Make each host a button that filters the dashboard by that host when clicked.';

/**
 * Click to filter, asked for the ways a user asks for it: in a new panel, as a follow-up in the same
 * chat, and on a dashboard, plus once not asked for, when it must not appear. The last case filters
 * by a column that the query computes.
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
