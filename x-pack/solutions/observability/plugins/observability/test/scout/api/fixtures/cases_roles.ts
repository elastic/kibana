/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-oblt';

const buildRole = (feature: Record<string, string[]>): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [{ base: [], feature, spaces: ['*'] }],
});

export const NO_KIBANA_PRIVILEGES_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [],
};

export const obsCasesAll = buildRole({ observabilityCases: ['all'] });
export const obsCasesV2All = buildRole({ observabilityCasesV2: ['all'] });
export const obsCasesV3All = buildRole({ observabilityCasesV3: ['all'] });
export const obsCasesNoDelete = buildRole({ observabilityCases: ['minimal_all'] });
export const obsCasesOnlyDelete = buildRole({ observabilityCases: ['cases_delete'] });
export const obsCasesRead = buildRole({ observabilityCases: ['read'] });
export const obsCasesV2NoReopenWithCreateComment = buildRole({
  observabilityCasesV2: ['read', 'cases_update', 'create', 'cases_delete', 'create_comment'],
});
export const obsCasesV2NoCreateCommentWithReopen = buildRole({
  observabilityCasesV2: ['read', 'update', 'create', 'cases_delete', 'case_reopen'],
});
