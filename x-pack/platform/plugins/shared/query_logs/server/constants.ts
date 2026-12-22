/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  QUERY_LOGS_INDEX,
  QUERY_LOGS_SELF_SEARCH,
  QUERY_LOGS_OPAQUE_ID,
} from '../common/constants';

export const QUERY_LOGS_SETTING = 'elasticsearch.querylog.enabled';

export const QUERY_LOGS_SETTING_FILTER_PATH = `*.${QUERY_LOGS_SETTING.replaceAll('.', '\\.')}`;
