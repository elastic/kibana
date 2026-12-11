/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HealthCheck } from '../../../common/health';
import {
  getHealthAutomationDisabledMessage,
  getHealthAutomationRunsAsAuthorMessage,
  getHealthAutomationWorkflowDisabledMessage,
  getHealthAutomationWorkflowMissingMessage,
  getHealthSlackChannelNotConnectedMessage,
  getHealthUnverifiedMessage,
} from '../../routes/error_messages';
import { isAutomationWorkflowMissing } from '../automations/is_automation_workflow_missing';
import type { NightshiftAutomationRecord } from '../automations/types';
import { readRunAs } from '../service_account/investigator_service_account';
import type { HealthContext } from './types';

const SLACK_CHANNEL_ID = /^[CGD][A-Z0-9]+$/;

export const checkAutomations = async ({
  request,
  spaceId,
  getAutomations,
  getWorkflowsManagement,
  serviceAccount,
  slackChannelBindingChecker,
}: HealthContext): Promise<HealthCheck[]> => {
  const automations = await getAutomations();
  let accountLookupFailed = false;
  const automationsAccountId = await serviceAccount
    .getStatus(request, spaceId)
    .then(({ serviceAccounts }) => serviceAccounts.find(({ kind }) => kind === 'automations')?.id)
    .catch(() => {
      accountLookupFailed = true;
      return undefined;
    });

  const check = (
    { id, name }: NightshiftAutomationRecord,
    status: HealthCheck['status'],
    reason: string,
    fix: HealthCheck['fix'] = 'none'
  ): HealthCheck[] => [{ area: 'automations', status, item: name, reason, fix, automationId: id }];

  const checkAutomation = async (
    automation: NightshiftAutomationRecord
  ): Promise<HealthCheck[]> => {
    if (!automation.isEnabled) {
      return check(automation, 'healthy', getHealthAutomationDisabledMessage());
    }
    if (
      await isAutomationWorkflowMissing(
        automation.workflowId,
        spaceId,
        request,
        getWorkflowsManagement
      )
    ) {
      return check(automation, 'error', getHealthAutomationWorkflowMissingMessage(), 'repair');
    }
    const workflow = await getWorkflowsManagement()?.management.getWorkflow(
      automation.workflowId ?? '',
      spaceId,
      request
    );
    if (workflow && !workflow.enabled) {
      return check(automation, 'error', getHealthAutomationWorkflowDisabledMessage());
    }
    if (accountLookupFailed) {
      return check(automation, 'unverified', getHealthUnverifiedMessage());
    }
    const runAs = workflow?.definition?.settings?.run_as ?? readRunAs(workflow?.yaml);
    if (automationsAccountId && runAs !== automationsAccountId) {
      return check(automation, 'warning', getHealthAutomationRunsAsAuthorMessage());
    }
    const channels = automation.trigger.rows.flatMap((row) =>
      row.kind === 'slack' ? (row.channels ?? []).filter((c) => SLACK_CHANNEL_ID.test(c)) : []
    );
    if (channels.length === 0) return [];
    if (!slackChannelBindingChecker) {
      return check(automation, 'unverified', getHealthUnverifiedMessage());
    }
    const bound = await Promise.all(
      channels.map((channel) => slackChannelBindingChecker(request, channel))
    );
    return bound.every(Boolean)
      ? []
      : check(automation, 'warning', getHealthSlackChannelNotConnectedMessage());
  };

  const results = await Promise.all(
    automations.map((automation) =>
      checkAutomation(automation).catch(() =>
        check(automation, 'unverified', getHealthUnverifiedMessage())
      )
    )
  );
  return results.flat();
};
