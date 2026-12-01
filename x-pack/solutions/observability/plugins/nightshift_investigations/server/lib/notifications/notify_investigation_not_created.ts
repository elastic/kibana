/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { GetAutomationsSoClient, GetInvestigationsClient } from '../../routes/types';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import type { NightshiftAutomationAttributes } from '../automations/types';
import { hasMarker } from '../automations/automation_budget';
import {
  getNotCreatedNoticeId,
  getNotStartedNoticeTargets,
  getWorkflowExecutionUrl,
  notifyInvestigationNotStarted,
} from './notify_investigation_not_started';
import type { InvestigationNotificationSource } from './send_investigation_notifications';

export interface NotCreatedNoticeDeps {
  getInvestigationsClient: GetInvestigationsClient;
  getAutomationsSoClient: GetAutomationsSoClient;
  getActions: () => ActionsPluginStart | undefined;
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readAutomationName = async (
  { getAutomationsSoClient }: NotCreatedNoticeDeps,
  { request, spaceId, logger }: InvestigationNotificationSource,
  automationId: string
): Promise<string | undefined> => {
  try {
    const { attributes } = await getAutomationsSoClient(
      request,
      spaceId
    ).get<NightshiftAutomationAttributes>(NIGHTSHIFT_AUTOMATION_SO_TYPE, automationId);
    return attributes.name;
  } catch (error) {
    logger.warn(`Could not read automation ${automationId}: ${describeError(error)}`);
    return undefined;
  }
};

/**
 * Tells the run's Slack channels that it failed before its investigation could be created, so
 * there is no conversation to route the failure through. Only applies when no conversation exists
 * and the run never had one. Never throws, so the caller keeps the run's original error.
 */
export const notifyInvestigationNotCreated = async (
  deps: NotCreatedNoticeDeps,
  source: InvestigationNotificationSource,
  { investigationId, reason }: { investigationId: string; reason: string }
): Promise<void> => {
  const { request, spaceId, executionId, kibanaUrl, logger, abortSignal } = source;
  try {
    const context = await deps
      .getInvestigationsClient(request, spaceId)
      .getNotCreatedNoticeContext(investigationId, executionId);
    if (!context) return;
    // Lifecycle subscribers key on the investigation record, which does not exist.
    logger.warn(
      `Investigation ${investigationId} was never created for execution ${executionId}; not emitting an investigation failure event`
    );
    const targets = getNotStartedNoticeTargets({
      notificationDestinations: context.notificationDestinations,
    });
    if (targets.length === 0) return;
    const automationName = context.automationId
      ? await readAutomationName(deps, source, context.automationId)
      : undefined;
    await notifyInvestigationNotStarted({
      getSoClient: () => deps.getAutomationsSoClient(request, spaceId),
      getActions: deps.getActions,
      request,
      spaceId,
      targets,
      notice: {
        type: 'not_created',
        executionId,
        reason,
        ...(automationName ? { automationName } : {}),
        workflowExecutionUrl: getWorkflowExecutionUrl({
          workflowId: context.workflowId,
          executionId,
          spaceId,
          kibanaUrl,
        }),
      },
      kibanaUrl,
      signal: abortSignal,
      logger,
    });
  } catch (error) {
    logger.warn(
      `Could not report that investigation ${investigationId} was not created: ${describeError(
        error
      )}`
    );
  }
};

/** Whether this execution's failure already went out as a not-created notice. */
export const wasReportedAsNotCreated = async (
  { getAutomationsSoClient }: Pick<NotCreatedNoticeDeps, 'getAutomationsSoClient'>,
  { request, spaceId, executionId }: InvestigationNotificationSource
): Promise<boolean> =>
  hasMarker(getAutomationsSoClient(request, spaceId), getNotCreatedNoticeId(executionId));
