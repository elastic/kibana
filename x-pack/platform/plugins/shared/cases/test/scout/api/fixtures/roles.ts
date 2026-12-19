/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';

/**
 * Builds a role with no base privileges and full index access, scoped to the given Kibana
 * feature privileges. Shared with the Security and Observability cases suites.
 */
export const buildKibanaFeatureRole = (feature: Record<string, string[]>): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [{ base: [], feature, spaces: ['*'] }],
});

const buildRole = buildKibanaFeatureRole;

export const NO_KIBANA_PRIVILEGES_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [],
};

export const casesAll = buildRole({ generalCases: ['all'] });
export const casesV2All = buildRole({ generalCasesV2: ['all'] });
export const casesV3All = buildRole({ generalCasesV3: ['all'] });
export const casesNoDelete = buildRole({ generalCases: ['minimal_all'] });
export const casesOnlyDelete = buildRole({ generalCases: ['cases_delete'] });
export const casesRead = buildRole({ generalCases: ['read'] });
export const casesV3NoAssignee = buildRole({
  generalCasesV3: ['minimal_read', 'cases_delete', 'case_reopen', 'create_comment'],
});
export const casesV3ReadAndAssignee = buildRole({
  generalCasesV3: ['minimal_read', 'cases_assign'],
});
export const casesV2NoReopenWithCreateComment = buildRole({
  generalCasesV2: ['read', 'update', 'create', 'cases_delete', 'create_comment'],
});
export const casesV2NoCreateCommentWithReopen = buildRole({
  generalCasesV2: ['read', 'update', 'create', 'cases_delete', 'case_reopen'],
});

export const obsCasesAll = buildRole({ observabilityCases: ['all'] });
export const obsCasesRead = buildRole({ observabilityCases: ['read'] });

export const secAll = buildRole({ siem: ['all'], securitySolutionCases: ['all'] });
export const secAllCasesNone = buildRole({ siem: ['all'] });
export const secReadCasesRead = buildRole({ siem: ['read'], securitySolutionCases: ['read'] });
