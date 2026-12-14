/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { KibanaFeatureConfig } from '@kbn/features-plugin/common';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core/server';
import { PLUGIN_ID, PLUGIN_NAME, QUERY_LOGS_READ_PRIVILEGE } from '../common/constants';

export const queryLogsFeature: KibanaFeatureConfig = {
  id: PLUGIN_ID,
  name: PLUGIN_NAME,
  privilegesTooltip: i18n.translate('xpack.queryLogs.feature.privilegesTooltip', {
    defaultMessage:
      'Users also need read access to query log data. The monitor cluster privilege is required to check whether query logging is enabled when no logs are available.',
  }),
  category: DEFAULT_APP_CATEGORIES.management,
  app: [],
  management: {
    clusterPerformance: [PLUGIN_ID],
  },
  privileges: {
    all: {
      app: [],
      api: [QUERY_LOGS_READ_PRIVILEGE],
      management: {
        clusterPerformance: [PLUGIN_ID],
      },
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['show'],
    },
    read: {
      app: [],
      api: [QUERY_LOGS_READ_PRIVILEGE],
      management: {
        clusterPerformance: [PLUGIN_ID],
      },
      savedObject: {
        all: [],
        read: [],
      },
      ui: ['show'],
    },
  },
};
