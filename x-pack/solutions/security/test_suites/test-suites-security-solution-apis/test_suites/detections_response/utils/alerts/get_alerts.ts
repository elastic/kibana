/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type SuperTest from 'supertest';
import type { Client } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';

import { getAlertsByIds, waitForRuleStatus } from '@kbn/detections-response-ftr-services';
import {
  type api_detection_engine_rule_monitoring_RuleExecutionStatus as RuleExecutionStatus,
  api_detection_engine_rule_monitoring_RuleExecutionStatusEnum as RuleExecutionStatusEnum,
  type RuleResponse,
} from '@kbn/security-solution-detection-common';
import { refreshIndex } from '..';

export type GetAlerts = (
  supertest: SuperTest.Agent,
  log: ToolingLog,
  es: Client,
  rule: RuleResponse,
  status?: RuleExecutionStatus,
  size?: number,
  afterDate?: Date
) => ReturnType<typeof getAlertsByIds>;

/**
 * returns all alerts: opened and closed
 */
export const getAlerts: GetAlerts = async (
  supertest,
  log,
  es,
  rule,
  status = RuleExecutionStatusEnum.succeeded,
  size,
  afterDate
) => {
  await waitForRuleStatus(status, { supertest, log, id: rule.id, afterDate });
  // Critically important that we wait for rule success AND refresh the write index in that order before we
  // assert that no Alerts were created. Otherwise, Alerts could be written but not available to query yet
  // when we search, causing tests that check that Alerts are NOT created to pass when they should fail.
  await refreshIndex(es, '.alerts-security.alerts-default*');
  return getAlertsByIds(supertest, log, [rule.id], size);
};
