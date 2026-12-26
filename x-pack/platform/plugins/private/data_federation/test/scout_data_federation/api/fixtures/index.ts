/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';

export { getDataSetByIdApiPath, getDataSourceByIdApiPath } from '../../../../common';

export const COMMON_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
} as const;

export const CUSTOM_ROLES: Record<string, KibanaRole> = {
  // The data source routes delegate authorization to Elasticsearch, which requires `manage`.
  data_source_manager: {
    elasticsearch: { cluster: ['manage'] },
    kibana: [],
  },
  data_set_manager: {
    elasticsearch: {
      cluster: ['manage'],
      indices: [{ names: ['*'], privileges: ['manage'] }],
    },
    kibana: [],
  },
};
