/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildKibanaFeatureRole as buildRole } from '@kbn/cases-plugin/test/scout/api/fixtures/roles';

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
