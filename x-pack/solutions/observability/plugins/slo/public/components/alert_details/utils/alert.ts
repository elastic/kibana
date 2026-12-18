/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { ALERT_ACTION_GROUP, ALERT_RULE_PARAMETERS } from '@kbn/rule-data-utils';
import { SUPPRESSED_PRIORITY_ACTION_ID } from '../../../../common/constants';
import { getActionGroupFromReason } from '../../../../common/burn_rate_rule/get_action_group_from_reason';
import type { BurnRateAlert } from '../types';
import type { WindowSchema } from '../../../typings';

export function getActionGroupWindow(alert: BurnRateAlert) {
  const alertActionGroup = alert.fields[ALERT_ACTION_GROUP];
  const actionGroup =
    alertActionGroup === SUPPRESSED_PRIORITY_ACTION_ID
      ? getActionGroupFromReason(alert.reason)
      : alertActionGroup;
  const actionGroupWindow = (
    (alert.fields[ALERT_RULE_PARAMETERS]?.windows ?? []) as WindowSchema[]
  ).find((window: WindowSchema) => window.actionGroup === actionGroup);
  return actionGroupWindow;
}
