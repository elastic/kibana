/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const PLUGIN_ID = 'queryLogs';

export const PLUGIN_NAME = i18n.translate('xpack.queryLogs.pluginName', {
  defaultMessage: 'Query logs',
});

export const QUERY_LOGS_SETTING = 'elasticsearch.querylog.enabled';
export const QUERY_LOGS_INDEX = 'logs-elasticsearch.querylog-*';

// A fixed ID lets an exact term exclude this page's searches, even when expensive queries are disabled.
export const QUERY_LOGS_OPAQUE_ID = `kibana:${PLUGIN_ID}`;
export const QUERY_LOGS_SELF_SEARCH = {
  term: { 'http.request.headers.x_opaque_id': QUERY_LOGS_OPAQUE_ID },
};

export const API_BASE_PATH = '/internal/query_logs';
export const QUERY_LOGS_READ_PRIVILEGE = 'read_query_logs';
export const SLOW_QUERY_MS = 500;
export const RECENT_QUERIES_LIMIT = 25;
export const SOURCE_LIMIT = 10;
export const QUERY_TYPES = ['dsl', 'esql', 'sql', 'eql', 'promql'] as const;
