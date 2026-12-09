/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { bold, clampSlackText, escapeMrkdwn, link } from '@elastic/isomer-sdk/slack';
import { addSpaceIdToPath, brandSpaceId } from '@kbn/core-spaces-common';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { KibanaRequest, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { InvestigationNotificationDestination } from '../../../common';
import type { NightshiftSettingsLocator } from '../../../common/locators';
import { claimNoticeMarker, consumeAutomationBudget } from '../automations/automation_budget';
import { ELASTIC_APPS_SLACK_CONNECTOR_ID } from '../automations/generate_workflow_yaml';
import { readSlackNotificationParams } from './slack_notification';
import type { InvestigationQuotaLimit } from '../../types';

export interface NotStartedNoticeTarget {
  connectorId: string;
  channel: string;
  threadTs?: string;
}

export type LimitNoticeReason =
  | { type: 'quota'; deniedBy: InvestigationQuotaLimit; limit?: number }
  | { type: 'automation'; automationId: string; automationName: string; limit?: number };

/** Why a run has no investigation to report through: a limit skipped it, or creating it failed. */
export type NotStartedNotice =
  | { type: 'limit_reached'; reason: LimitNoticeReason }
  | {
      type: 'not_created';
      executionId: string;
      reason: string;
      workflowExecutionUrl?: string;
    };

/**
 * One marker per Slack channel, limit and UTC day, kept in the automation budget saved object. The
 * automatic limit keeps the id it had before there were other limits.
 */
export const getQuotaNoticeId = (
  channel: string,
  deniedBy: InvestigationQuotaLimit = 'automatic'
): string =>
  deniedBy === 'automatic'
    ? `investigation-quota-notice:${channel}`
    : `investigation-quota-notice:${deniedBy}:${channel}`;

const getLimitNoticeId = (channel: string, reason: LimitNoticeReason): string =>
  reason.type === 'quota'
    ? getQuotaNoticeId(channel, reason.deniedBy)
    : `automation-limit-notice:${reason.automationId}:${channel}`;

/** One marker per failed execution, for all its channels. Unlike limit markers it never resets. */
const getNotCreatedNoticeId = (executionId: string): string =>
  `investigation-not-created-notice:${executionId}`;

/**
 * A run started by a Slack message hears back in its thread. Any other run notifies the channels
 * its automation posts to, at top level. Thread-mode destinations are skipped unless
 * `includeThreads` is set, in which case the notice replies in their thread.
 */
export const getNotStartedNoticeTargets = ({
  slackThread,
  notificationDestinations = [],
  includeThreads = false,
}: {
  slackThread?: { channel: string; thread_ts: string };
  notificationDestinations?: InvestigationNotificationDestination[];
  includeThreads?: boolean;
}): NotStartedNoticeTarget[] => {
  if (slackThread) {
    return [
      {
        connectorId: ELASTIC_APPS_SLACK_CONNECTOR_ID,
        channel: slackThread.channel,
        threadTs: slackThread.thread_ts,
      },
    ];
  }
  return notificationDestinations.flatMap(({ type, connector_id: connectorId, params }) => {
    const slack = type === 'slack' ? readSlackNotificationParams(params) : undefined;
    if (!slack) return [];
    const { channel, thread_ts: threadTs } = slack;
    if (threadTs === undefined) return [{ connectorId, channel }];
    return includeThreads ? [{ connectorId, channel, threadTs }] : [];
  });
};

const countOf = (limit: number, noun: string): string =>
  `${limit} ${noun}${limit === 1 ? '' : 's'}`;

const getAutomationLimitReachedMessage = ({
  automationName,
  limit,
}: {
  automationName: string;
  limit?: number;
}): string => {
  const name = bold(automationName.replace(/\s+/g, ' ').trim());
  const reached =
    limit === undefined
      ? 'its daily limit'
      : `its daily limit of ${countOf(limit, 'investigation')}`;
  return `The automation ${name} has reached ${reached}. It resumes at 00:00 UTC, or an admin can raise the limit on the automation.`;
};

const QUOTA_REACHED: Record<InvestigationQuotaLimit, (limit?: number) => string> = {
  automatic: (limit) =>
    limit === undefined
      ? "today's limit for automatic investigations across all automations"
      : `today's limit of ${countOf(limit, 'automatic investigation')} across all automations`,
  manual: (limit) =>
    limit === undefined
      ? "today's limit for manual investigations"
      : `today's limit of ${countOf(limit, 'manual investigation')}`,
  all: (limit) =>
    limit === undefined
      ? "today's limit for all investigations"
      : `today's limit of ${countOf(limit, 'investigation')} in total`,
};

/** Readers may lack the privilege to change settings, so the text addresses an admin. */
export const getInvestigationQuotaReachedMessage = ({
  settingsUrl,
  limit,
  deniedBy = 'automatic',
}: {
  settingsUrl?: string;
  limit?: number;
  deniedBy?: InvestigationQuotaLimit;
} = {}): string => {
  const settings = settingsUrl !== undefined ? `<${settingsUrl}|settings>` : 'settings';
  const reached = `Elastic nightshift has reached ${QUOTA_REACHED[deniedBy](limit)}.`;
  if (limit === 0) {
    return `${reached} New investigations stay blocked until an admin changes the limit or turns off enforcement in ${settings}.`;
  }
  return `${reached} New investigations resume at 00:00 UTC, or an admin can raise the limit in ${settings}.`;
};

const getNoticeText = ({
  notice,
  settingsLocator,
  spaceId,
  kibanaUrl,
}: {
  notice: NotStartedNotice;
  settingsLocator?: Pick<NightshiftSettingsLocator, 'getRedirectUrl'>;
  spaceId: string;
  kibanaUrl?: string;
}): string => {
  if (notice.type === 'not_created') return getInvestigationNotCreatedMessage(notice);
  const { reason } = notice;
  if (reason.type === 'automation') return getAutomationLimitReachedMessage(reason);
  return getInvestigationQuotaReachedMessage({
    settingsUrl: settingsLocator
      ? getNightshiftSettingsUrl({ locator: settingsLocator, spaceId, kibanaUrl })
      : undefined,
    limit: reason.limit,
    deniedBy: reason.deniedBy,
  });
};

/** Absolute settings URL in the workflow's space, or undefined when it can't be built. */
export const getNightshiftSettingsUrl = ({
  locator,
  spaceId,
  kibanaUrl,
}: {
  locator: Pick<NightshiftSettingsLocator, 'getRedirectUrl'>;
  spaceId: string;
  kibanaUrl?: string;
}): string | undefined => {
  if (!kibanaUrl) return undefined;
  try {
    return new URL(
      locator.getRedirectUrl({ tab: 'investigations' }, { spaceId }),
      kibanaUrl
    ).toString();
  } catch {
    return undefined;
  }
};

const MAX_NOT_CREATED_REASON_LENGTH = 500;

const HTTP_ERROR_BODY = /^HTTP (\d{3}): (\{.*\})$/s;

/**
 * A failed HTTP step reports `HTTP <status>: <JSON response body>`. Only the body's `message` is
 * shown, so channel members don't see the internal API payload.
 */
const getReadableReason = (reason: string): string => {
  const match = HTTP_ERROR_BODY.exec(reason.trim());
  if (!match) return reason;
  const [, status, body] = match;
  try {
    const parsed: unknown = JSON.parse(body);
    const message =
      parsed !== null && typeof parsed === 'object' && 'message' in parsed
        ? parsed.message
        : undefined;
    return typeof message === 'string' && message.trim()
      ? message
      : `Request failed with status ${status}`;
  } catch {
    return `Request failed with status ${status}`;
  }
};

export const getInvestigationNotCreatedMessage = ({
  reason,
  workflowExecutionUrl,
}: {
  reason: string;
  workflowExecutionUrl?: string;
}): string => {
  const cause = clampSlackText(
    escapeMrkdwn(getReadableReason(reason).replace(/\s+/g, ' ').trim() || 'Investigation failed'),
    MAX_NOT_CREATED_REASON_LENGTH
  );
  const details =
    workflowExecutionUrl !== undefined
      ? link(workflowExecutionUrl, 'View the failed workflow execution')
      : 'The workflow execution history has the details.';
  return `Elastic nightshift could not start an investigation: ${cause}. ${details}`;
};

/** Absolute URL of a workflow execution in its space, or undefined when it can't be built. */
export const getWorkflowExecutionUrl = ({
  workflowId,
  executionId,
  spaceId,
  kibanaUrl,
}: {
  workflowId: string;
  executionId: string;
  spaceId: string;
  kibanaUrl?: string;
}): string | undefined => {
  if (!kibanaUrl) return undefined;
  const query = new URLSearchParams({ executionId, tab: 'executions' });
  try {
    return new URL(
      addSpaceIdToPath(
        kibanaUrl,
        spaceId,
        `/app/workflows/${encodeURIComponent(workflowId)}?${query.toString()}`
      )
    ).toString();
  } catch {
    return undefined;
  }
};

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Posts a notice for a run that has no investigation. A limit notice goes out once per channel,
 * limit and UTC day; a not-created notice once per execution. Never throws, so a failed post cannot
 * change the run's outcome.
 */
export const notifyInvestigationNotStarted = async ({
  getSoClient,
  getActions,
  request,
  spaceId,
  targets,
  notice,
  settingsLocator,
  kibanaUrl,
  signal,
  logger,
}: {
  getSoClient: () => Pick<SavedObjectsClientContract, 'get' | 'create' | 'update'>;
  getActions: () => ActionsPluginStart | undefined;
  request: KibanaRequest;
  spaceId: string;
  targets: NotStartedNoticeTarget[];
  notice: NotStartedNotice;
  settingsLocator?: Pick<NightshiftSettingsLocator, 'getRedirectUrl'>;
  kibanaUrl?: string;
  signal: AbortSignal;
  logger: Pick<Logger, 'warn'>;
}): Promise<void> => {
  if (targets.length === 0 || signal.aborted) return;
  const text = getNoticeText({ notice, settingsLocator, spaceId, kibanaUrl });
  try {
    const soClient = getSoClient();
    // Claimed before posting, so a failed post is not retried.
    if (
      notice.type === 'not_created' &&
      !(await claimNoticeMarker(soClient, getNotCreatedNoticeId(notice.executionId)))
    ) {
      return;
    }
    let actionsClient:
      | Awaited<ReturnType<ActionsPluginStart['getActionsClientWithRequestInSpace']>>
      | undefined;
    for (const { connectorId, channel, threadTs } of targets) {
      if (signal.aborted) return;
      try {
        if (
          notice.type === 'limit_reached' &&
          !(await consumeAutomationBudget(soClient, getLimitNoticeId(channel, notice.reason), 1))
        ) {
          continue;
        }
        if (!actionsClient) {
          const actions = getActions();
          if (!actions) {
            logger.warn('Could not post the investigation notice: actions plugin is unavailable');
            return;
          }
          actionsClient = await actions.getActionsClientWithRequestInSpace(
            request,
            brandSpaceId(spaceId)
          );
        }
        const response = await actionsClient.execute({
          actionId: connectorId,
          signal,
          params: {
            subAction: 'sendMessage',
            subActionParams: { channel, text, ...(threadTs ? { threadTs } : {}) },
          },
        });
        if (response.status !== 'ok') {
          logger.warn(
            `Could not post the investigation notice to ${channel}: ${
              response.serviceMessage || response.message || 'Slack delivery failed'
            }`
          );
        }
      } catch (error) {
        logger.warn(
          `Could not post the investigation notice to ${channel}: ${describeError(error)}`
        );
      }
    }
  } catch (error) {
    logger.warn(`Could not post the investigation notice: ${describeError(error)}`);
  }
};
