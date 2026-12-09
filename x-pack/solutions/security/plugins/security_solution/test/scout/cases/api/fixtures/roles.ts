/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';

const buildRole = (feature: Record<string, string[]>): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [{ base: [], feature, spaces: ['*'] }],
});

export const NO_KIBANA_PRIVILEGES_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [{ names: ['*'], privileges: ['all'] }] },
  kibana: [],
};

export const secAll = buildRole({ siem: ['all'], securitySolutionCases: ['all'] });
export const secCasesV2All = buildRole({ siem: ['all'], securitySolutionCasesV2: ['all'] });
export const secCasesV3All = buildRole({ siem: ['all'], securitySolutionCasesV3: ['all'] });
export const secAllCasesNoDelete = buildRole({
  siem: ['all'],
  securitySolutionCases: ['minimal_all'],
});
export const secAllCasesOnlyDelete = buildRole({
  siem: ['all'],
  securitySolutionCases: ['cases_delete'],
});
export const secAllCasesRead = buildRole({ siem: ['all'], securitySolutionCases: ['read'] });
export const secAllCasesNone = buildRole({ siem: ['all'] });
export const secReadCasesAll = buildRole({ siem: ['read'], securitySolutionCases: ['all'] });
export const secReadCasesRead = buildRole({ siem: ['read'], securitySolutionCases: ['read'] });
export const secRead = buildRole({ siem: ['read'], securitySolutionCases: ['read'] });
export const secReadCasesNone = buildRole({ siem: ['read'] });
export const secCasesV2NoReopenWithCreateComment = buildRole({
  siem: ['all'],
  securitySolutionCasesV2: ['read', 'update', 'create', 'cases_delete', 'create_comment'],
});
export const secCasesV2NoCreateCommentWithReopen = buildRole({
  siem: ['all'],
  securitySolutionCasesV2: ['read', 'update', 'create', 'delete', 'case_reopen'],
});
