/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { GetInvestigationsClient } from '../routes/types';
import {
  followUpRecoveredAlertStepCommonDefinition,
  followUpRecoveredAlertStepInputSchema,
} from '../../common/workflows/steps/follow_up_recovered_alert';

export const followUpRecoveredAlertStepDefinition = (
  getInvestigationsClient: GetInvestigationsClient
) =>
  createServerStepDefinition({
    ...followUpRecoveredAlertStepCommonDefinition,
    handler: async (context) => {
      const request = context.contextManager.getFakeRequest();
      // getFakeRequest() does not carry space info, so the space ID must be extracted from the
      // workflow context explicitly. See https://github.com/elastic/kibana/issues/284786.
      const { workflow } = context.contextManager.getContext();
      const input = followUpRecoveredAlertStepInputSchema.parse(context.input);
      const result = await getInvestigationsClient(
        request,
        workflow.spaceId
      ).followUpRecoveredAlert({
        alertUuid: input.alert_uuid,
        alertId: input.alert_id,
        alertStart: input.alert_start,
        recoveredAt: input.recovered_at,
        ruleId: input.rule_id ?? undefined,
        ruleName: input.rule_name ?? undefined,
        ruleTypeId: input.rule_type_id ?? undefined,
        ruleTags: input.rule_tags ?? undefined,
      });
      return { output: result ?? { skip_reason: 'no_open_investigation' as const } };
    },
  });
