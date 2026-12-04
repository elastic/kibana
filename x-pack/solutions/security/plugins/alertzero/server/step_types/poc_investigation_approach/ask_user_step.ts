/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory investigation-approach probe. Not product code. Copied from the AlertZero
 * memory demo branch.
 *
 * Asks each alert's user whether the activity was theirs, for an analyst's investigation. Stands in
 * for a real ask-the-user path, which AlertZero does not have: the reply is constructed.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { pocAskUserStepCommonDefinition } from '../../../common/step_types/poc_investigation_approach';
import { ASK_USER_ALERT_FIELDS, askUser, type AskedUser } from './ask_user';

export const getPocAskUserStepDefinition = () =>
  createServerStepDefinition({
    ...pocAskUserStepCommonDefinition,
    handler: async ({ input: rawInput, contextManager }) => {
      const input = pocAskUserStepCommonDefinition.inputSchema.parse(rawInput);
      const { spaceId } = contextManager.getContext().workflow;
      const search = await contextManager.getScopedEsClient().search<Record<string, unknown>>({
        index: `.alerts-security.alerts-${spaceId}`,
        size: input.alert_ids.length,
        _source: [...ASK_USER_ALERT_FIELDS],
        query: { ids: { values: input.alert_ids } },
      });
      const found = new Map(
        search.hits.hits.map(({ _id, _source }) => [String(_id), _source ?? {}])
      );

      const asked: AskedUser[] = [];
      const notAsked: Array<{ alert_id: string; reason: string }> = [];
      for (const alertId of input.alert_ids) {
        const source = found.get(alertId);
        if (!source) {
          notAsked.push({ alert_id: alertId, reason: 'alert not found' });
          continue;
        }
        const result = askUser(alertId, source);
        if ('asked' in result) asked.push(result.asked);
        else notAsked.push({ alert_id: alertId, reason: result.reason });
      }
      return { output: { asked, not_asked: notAsked } };
    },
  });
