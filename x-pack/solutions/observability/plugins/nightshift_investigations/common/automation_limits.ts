/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLO_BURN_RATE_RULE_TYPE_ID } from '@kbn/rule-data-utils';

export const MAX_RULE_NAMES = 100;
export const MAX_ALERT_SOURCES = 20;
export const MAX_RULE_TYPE_IDS = 20;
export const MAX_ACTION_GROUPS = 20;
export const MAX_MESSAGE_FILTER_LENGTH = 1000;
export const MAX_ALERT_SOURCE_LENGTH = 64;
/**
 * The rule types whose alerts the automations service account (`nightshift_automations`) can read,
 * so an alert reason filter can look up their reason. It holds `feature_slo.read` on stateful and
 * Serverless. Widen this list when the account is granted read access to more rule types' alerts.
 */
export const MESSAGE_FILTER_RULE_TYPE_IDS: readonly string[] = [SLO_BURN_RATE_RULE_TYPE_ID];
/** Whether an alert reason filter can apply to every rule type in `ruleTypeIds`, which must not be empty. */
export const supportsMessageFilter = (ruleTypeIds: readonly string[] | undefined): boolean =>
  ruleTypeIds !== undefined &&
  ruleTypeIds.length > 0 &&
  ruleTypeIds.every((id) => MESSAGE_FILTER_RULE_TYPE_IDS.includes(id));
export type AlertSourceMode = 'include' | 'exclude';
export const CLASSIC_ALERT_SOURCE = 'classic';
export const UNIVERSAL_ALERT_SOURCE = 'internal';
export const EXTERNAL_ALERT_SOURCE = 'external';
// Leave room in the investigation message for trigger context, including Slack message text.
export const MAX_AUTOMATION_INSTRUCTIONS_LENGTH = 5000;
