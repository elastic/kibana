/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isInvestigationQuotaReached,
  type InvestigationQuotaGroup,
  type InvestigationQuotasResponse,
} from '@kbn/nightshift-investigations-plugin/common';

export type AutomationBlockingLimit = Extract<
  InvestigationQuotaGroup,
  'automatic_investigation' | 'total_investigation'
>;

/** The deployment-wide limit that blocks every automation today, if any. */
export const getAutomationBlockingLimit = (
  quotas?: InvestigationQuotasResponse
): AutomationBlockingLimit | undefined =>
  quotas === undefined
    ? undefined
    : (['total_investigation', 'automatic_investigation'] as const).find((group) =>
        isInvestigationQuotaReached({
          enabled: quotas.enabled,
          limit: quotas.limits[group],
          count: quotas.counts[group],
        })
      );
