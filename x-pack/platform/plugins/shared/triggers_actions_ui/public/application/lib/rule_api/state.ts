/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { buildPath } from '@kbn/core-http-browser';
import type { HttpSetup } from '@kbn/core/public';
import type { AsApiContract, RewriteRequestCase } from '@kbn/actions-plugin/common';
import type { RuleTaskState } from '../../../types';
import { INTERNAL_BASE_ALERTING_API_PATH } from '../../constants';

const rewriteBodyRes: RewriteRequestCase<RuleTaskState> = ({
  rule_type_state: alertTypeState,
  alerts: alertInstances,
  previous_started_at: previousStartedAt,
  ...rest
}: any) => ({
  ...rest,
  alertTypeState,
  alertInstances,
  previousStartedAt,
});

type EmptyHttpResponse = '';
export async function loadRuleState({
  http,
  ruleId,
}: {
  http: HttpSetup;
  ruleId: string;
}): Promise<RuleTaskState> {
  return (await http
    .get<AsApiContract<RuleTaskState> | EmptyHttpResponse>(
      buildPath(`${INTERNAL_BASE_ALERTING_API_PATH}/rule/{ruleId}/state`, { ruleId })
    )
    .then((state) => (state ? rewriteBodyRes(state) : {}))) as RuleTaskState;
}
