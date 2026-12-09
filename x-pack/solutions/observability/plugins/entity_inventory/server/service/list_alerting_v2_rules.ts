/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import { MAX_V2_RULE_IDS } from '../inventory/alerts';
import type { ListAlertingV2Rules } from './inventory_service';

type SpaceId = Parameters<AlertingServerStart['getRulesClientWithRequestInSpace']>[1];

/**
 * Looks up the alert rules of a space with the requesting user's rules client. Signal rules are
 * left out because they never raise alerts. The lookup also returns the total, so a space with more
 * rules than one page holds is reported by the caller and not counted from a partial list.
 */
export const createListAlertingV2Rules =
  (
    alertingVTwo: AlertingServerStart,
    request: KibanaRequest,
    spaceId: SpaceId
  ): ListAlertingV2Rules =>
  async () => {
    const rulesClient = await alertingVTwo.getRulesClientWithRequestInSpace(request, spaceId);
    const { items, total } = await rulesClient.findRules({
      perPage: MAX_V2_RULE_IDS,
      filter: 'kind: alert',
    });
    return {
      rules: items.map(({ id, grouping }) => ({ id, groupingFields: grouping?.fields ?? [] })),
      total,
    };
  };
