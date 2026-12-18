/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';

interface UnauthorizedCaller {
  description: string;
  role: KibanaRole;
}

const defaultSpaceRole = ({
  base = [],
  feature = {},
}: {
  base?: string[];
  feature?: Record<string, string[]>;
}): KibanaRole => ({
  elasticsearch: { cluster: [] },
  kibana: [{ base, feature, spaces: ['default'] }],
});

/**
 * Callers that must be rejected by every `ftrApis` route: the privilege is granted to nobody but the
 * superuser, so no Kibana base privilege or feature privilege on the default space is enough.
 */
export const UNAUTHORIZED_CALLERS: readonly UnauthorizedCaller[] = [
  {
    description: 'user with no access',
    role: { elasticsearch: { cluster: [] }, kibana: [] },
  },
  {
    description: 'rbac user with read on default space',
    role: defaultSpaceRole({ base: ['read'] }),
  },
  {
    description: 'rbac user with all on default space',
    role: defaultSpaceRole({ base: ['all'] }),
  },
  {
    description: 'rbac user with all on SO management on default space',
    role: defaultSpaceRole({ feature: { savedObjectsManagement: ['all'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_so_tagging_read_user',
    role: defaultSpaceRole({ feature: { savedObjectsTagging: ['read'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_so_tagging_write_user',
    role: defaultSpaceRole({ feature: { savedObjectsTagging: ['all'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_dashboard_read_user',
    role: defaultSpaceRole({ feature: { dashboard: ['read'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_visualize_read_user',
    role: defaultSpaceRole({ feature: { visualize: ['read'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_advanced_settings_read_user',
    role: defaultSpaceRole({ feature: { advancedSettings: ['read'] } }),
  },
  {
    description: 'a_kibana_rbac_default_space_maps_read_user',
    role: defaultSpaceRole({ feature: { maps: ['read'] } }),
  },
];
