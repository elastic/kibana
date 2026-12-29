/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_RULE_PARAMETERS } from '@kbn/rule-data-utils';

/** The rule params the alert was created with, or an empty object when the alert has none. */
export const getAlertRuleParams = <TParams extends object>(
  alert: Record<string, unknown>
): Partial<TParams> => {
  const { [ALERT_RULE_PARAMETERS]: params } = alert;
  return params != null && typeof params === 'object' ? (params as Partial<TParams>) : {};
};
