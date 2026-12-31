/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import {
  MAX_ID_LENGTH,
  MAX_TITLE_LENGTH,
  SIGNIFICANT_EVENTS_ALERT_SOURCE,
} from '@kbn/significant-events-schema';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { SLACK_MESSAGE_EVENT_ID } from '@kbn/connector-specs';
import { isBoom, serverUnavailable } from '@hapi/boom';
import pRetry, { AbortError } from 'p-retry';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { NightshiftSettingsLocator } from '../../common/locators';
import {
  getNotStartedNoticeTargets,
  notifyInvestigationNotStarted,
  type LimitNoticeReason,
} from '../lib/notifications/notify_investigation_not_started';
import {
  alertSnapshotSchema,
  DEFAULT_MANUAL_INVESTIGATION_SUBJECT_ID,
  toSlackThreadSubjectId,
  type InvestigationAlertSnapshot,
} from '../../common';
import {
  triggerInvestigationStepCommonDefinition,
  triggerInvestigationStepInputSchema,
} from '../../common/workflows/steps/trigger_investigation';
import type {
  GetAlertsClient,
  GetAutomationsSoClient,
  GetEpisodeLookup,
  GetInvestigationsClient,
} from '../routes/types';
import {
  getAlertLookupUnavailableMessage,
  getAutomationWorkflowMismatchMessage,
  getManualMessageRequiredMessage,
  getManualRunSubjectMessage,
  getOnlyScheduleRunnableMessage,
  getSlackThreadMessageRequiredMessage,
  getSlackThreadRequiredMessage,
  getSlackThreadSubjectIdConflictMessage,
  getSubjectIdRequiredMessage,
} from '../routes/error_messages';
import { fetchInvestigationAlertSnapshots, type EnrichAlertSnapshot } from '../lib/alert_snapshot';
import type { AlertContextProviderRegistry } from '../lib/alert_context_providers';
import { toSlackDisplayText } from '../lib/slack_display_text';
import {
  isScheduleOnlyAutomation,
  MANUAL_AUTOMATION_TRIGGER_SOURCE,
} from '../../common/automation_run';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../saved_objects/automation_saved_object';
import type { NightshiftAutomationAttributes } from '../lib/automations/types';
import { createAutomationBudget, readAutomationUsage } from '../lib/automations/automation_budget';
import {
  matchesAlertReason,
  matchesSlackMessageFilters,
  planAlertMessageFilters,
} from '../lib/automations/message_filter';
import { ALERT_TRIGGER_TYPE } from '../lib/automations/generate_workflow_yaml';
import { AutomationDailyLimitReachedError, InvestigationQuotaDeniedError } from '../client/errors';
import type { AutomationBudget } from '../types';
import { alertIdentityOf, triggeringAlertOf, type NightshiftTelemetryClient } from '../telemetry';

const ALERT_VISIBILITY_RETRY_OPTIONS = { retries: 4, factor: 1, minTimeout: 500 } as const;

const resolveAlerts = async ({
  subjectId,
  request,
  spaceId,
  getAlertsClient,
  getEpisodeLookup,
  enrich,
}: {
  subjectId: string;
  request: KibanaRequest;
  spaceId: string;
  getAlertsClient: GetAlertsClient;
  getEpisodeLookup: GetEpisodeLookup;
  enrich?: EnrichAlertSnapshot;
}) => {
  const alertsClient = await getAlertsClient(request);
  if (!alertsClient) {
    throw serverUnavailable(getAlertLookupUnavailableMessage());
  }
  const episodeLookup = getEpisodeLookup(request, spaceId);
  return pRetry(async () => {
    try {
      return await fetchInvestigationAlertSnapshots({
        alertsClient,
        alertIds: [subjectId],
        enrich,
        ...episodeLookup,
      });
    } catch (error) {
      if (isBoom(error, 404)) throw error;
      throw new AbortError(error instanceof Error ? error : String(error));
    }
  }, ALERT_VISIBILITY_RETRY_OPTIONS);
};

const statusCodeOf = (error: unknown): number | undefined => {
  if (isBoom(error)) return error.output.statusCode;
  const statusCode = (error as { statusCode?: unknown } | undefined)?.statusCode;
  return typeof statusCode === 'number' ? statusCode : undefined;
};

/**
 * The reason of a classic alert, which the alert status changed event does not carry. `not_found`
 * when no alert the automations account can read has this id, and `forbidden` when the lookup
 * itself is denied.
 */
const resolveAlertReason = async (
  params: Parameters<typeof resolveAlerts>[0]
): Promise<{ reason?: string } | 'not_found' | 'forbidden'> => {
  try {
    const [alert] = await resolveAlerts(params);
    return { reason: alert && alert.alert_version !== 'v2' ? alert.reason : undefined };
  } catch (error) {
    const statusCode = statusCodeOf(error);
    if (statusCode === 404) return 'not_found';
    if (statusCode === 403) return 'forbidden';
    throw error;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Why an alert does not start a run under the automation's alert reason filters, or undefined when
 * it does. A filtered alert the lookup cannot find (`alert_not_found`) or is denied
 * (`alert_unreadable`) is skipped with a warning, so the cause stays visible, and is neither failed
 * nor retried.
 */
const getAlertMessageFilterSkipReason = async ({
  rows,
  event,
  logger,
  ...lookup
}: Parameters<typeof resolveAlerts>[0] & {
  rows: NightshiftAutomationAttributes['trigger']['rows'];
  event: Record<string, unknown>;
  logger: Pick<Logger, 'warn'>;
}): Promise<'message_filter' | 'alert_not_found' | 'alert_unreadable' | undefined> => {
  const plan = planAlertMessageFilters(rows, event);
  if (plan.kind === 'match') return undefined;
  if (plan.kind === 'no_match') return 'message_filter';
  const resolved = await resolveAlertReason(lookup);
  if (resolved === 'not_found' || resolved === 'forbidden') {
    const rule = isRecord(event.rule) ? event.rule : {};
    logger.warn(
      `Could not ${resolved === 'forbidden' ? 'read' : 'find'} alert ${lookup.subjectId} (rule type ${String(rule.ruleTypeId)}) to check its reason against the automation message filter, so the run was skipped. The automations service account may lack read access to this rule type's alerts.`
    );
    return resolved === 'forbidden' ? 'alert_unreadable' : 'alert_not_found';
  }
  return matchesAlertReason(plan.rows, resolved.reason) ? undefined : 'message_filter';
};

const resolveAlertWithContext = async ({
  alertContextProviders,
  suppliedAlerts,
  subjectId,
  request,
  spaceId,
  getAlertsClient,
  getEpisodeLookup,
  logger,
}: {
  alertContextProviders: AlertContextProviderRegistry | undefined;
  suppliedAlerts: NonNullable<
    z.infer<typeof triggerInvestigationStepInputSchema>['context']
  >[string];
  subjectId: string;
  request: KibanaRequest;
  spaceId: string;
  getAlertsClient: GetAlertsClient;
  getEpisodeLookup: GetEpisodeLookup;
  logger: Pick<Logger, 'warn'>;
}): Promise<{ index: number; alert: InvestigationAlertSnapshot } | undefined> => {
  if (!alertContextProviders || !Array.isArray(suppliedAlerts)) return undefined;
  const index = suppliedAlerts.findIndex((alert) => {
    if ((alert as { id?: unknown } | null)?.id !== subjectId) return false;
    const supplied = alertSnapshotSchema.safeParse(alert);
    return supplied.success && alertContextProviders.has(supplied.data.rule_type_id);
  });
  if (index === -1) return undefined;
  try {
    const [resolved] = await resolveAlerts({
      subjectId,
      request,
      spaceId,
      getAlertsClient,
      getEpisodeLookup,
      enrich: (snapshot, alert) =>
        alertContextProviders.enrich({ snapshot, alert, spaceId, request }),
    });
    return resolved?.alert_version !== 'v2' && resolved?.rule_type_context
      ? { index, alert: resolved }
      : undefined;
  } catch (error) {
    logger.warn(
      `Could not add the rule type context to alert ${subjectId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return undefined;
  }
};

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** A Slack-triggered thread is summarized by its message: stored workflows still pass the automation name as `summary`. */
const toSubjectSummary = (
  input: z.infer<typeof triggerInvestigationStepInputSchema>,
  triggeredBy: string | undefined,
  event: unknown
): string | undefined => {
  if (input.subject_type !== 'slack_thread' || triggeredBy !== SLACK_MESSAGE_EVENT_ID) {
    return input.summary;
  }
  const text =
    typeof event === 'object' && event !== null && 'text' in event ? event.text : undefined;
  return nonEmptyString(toSlackDisplayText(typeof text === 'string' ? text : undefined));
};

const toSubjectId = ({
  subject_type: subjectType,
  subject_id: subjectId,
  slack_thread: slackThread,
  message,
}: z.infer<typeof triggerInvestigationStepInputSchema>): string => {
  if (subjectType === 'slack_thread') {
    if (!slackThread) throw new Error(getSlackThreadRequiredMessage());
    if (subjectId) {
      throw new Error(getSlackThreadSubjectIdConflictMessage());
    }
    if (!message?.trim()) throw new Error(getSlackThreadMessageRequiredMessage());
    return toSlackThreadSubjectId(slackThread);
  }
  if (subjectType === 'manual') {
    if (!message?.trim()) throw new Error(getManualMessageRequiredMessage());
    return subjectId ?? DEFAULT_MANUAL_INVESTIGATION_SUBJECT_ID;
  }
  if (!subjectId) {
    throw new Error(getSubjectIdRequiredMessage());
  }
  return subjectId;
};

export const triggerInvestigationStepDefinition = (
  getInvestigationsClient: GetInvestigationsClient,
  getAutomationsSoClient: GetAutomationsSoClient,
  getAlertsClient: GetAlertsClient,
  getEpisodeLookup: GetEpisodeLookup,
  getActions: () => ActionsPluginStart | undefined,
  settingsLocator: NightshiftSettingsLocator,
  telemetry: NightshiftTelemetryClient,
  alertContextProviders?: AlertContextProviderRegistry
) =>
  createServerStepDefinition({
    ...triggerInvestigationStepCommonDefinition,
    handler: async (context) => {
      const request = context.contextManager.getFakeRequest();
      // getFakeRequest() does not carry space info, so the space ID must be extracted from the
      // workflow context explicitly. See https://github.com/elastic/kibana/issues/284786.
      const { workflow, kibanaUrl, execution, event } = context.contextManager.getContext();
      const spaceId = workflow.spaceId;
      const input = triggerInvestigationStepInputSchema.parse(context.input);
      let automationBudget: AutomationBudget | undefined;
      let automationName: string | undefined;
      let isManualAutomationRun = false;
      let isDailyLimitReached = false;
      if (input.automation_id) {
        const soClient = getAutomationsSoClient(request, spaceId);
        const { attributes: automation } = await soClient.get<NightshiftAutomationAttributes>(
          NIGHTSHIFT_AUTOMATION_SO_TYPE,
          input.automation_id
        );
        if (automation.workflowId !== workflow.id) {
          throw new Error(getAutomationWorkflowMismatchMessage());
        }
        automationName = automation.name;
        // Public workflow inputs and metadata cannot grant manual accounting.
        isManualAutomationRun = execution.triggeredBy === MANUAL_AUTOMATION_TRIGGER_SOURCE;
        if (isManualAutomationRun && !isScheduleOnlyAutomation(automation)) {
          throw new Error(getOnlyScheduleRunnableMessage());
        }
        if (
          execution.triggeredBy === SLACK_MESSAGE_EVENT_ID &&
          !matchesSlackMessageFilters(automation.trigger.rows, isRecord(event) ? event : {})
        ) {
          context.logger.debug(
            `Skipped Slack message for automation ${input.automation_id}: no message filter matched`
          );
          return { output: { skip_reason: 'message_filter' as const } };
        }
        if (
          execution.triggeredBy === ALERT_TRIGGER_TYPE &&
          input.subject_type === 'alert' &&
          input.subject_id
        ) {
          const skipReason = await getAlertMessageFilterSkipReason({
            rows: automation.trigger.rows,
            event: isRecord(event) ? event : {},
            subjectId: input.subject_id,
            request,
            spaceId,
            getAlertsClient,
            getEpisodeLookup,
            logger: context.logger,
          });
          if (skipReason) {
            context.logger.debug(
              `Skipped alert ${input.subject_id} for automation ${input.automation_id}: ${skipReason}`
            );
            return { output: { skip_reason: skipReason } };
          }
        }
        if (!isManualAutomationRun) {
          const { dailyDispatchLimit } = automation.runtime;
          automationBudget = createAutomationBudget(
            soClient,
            input.automation_id,
            dailyDispatchLimit
          );
          isDailyLimitReached =
            dailyDispatchLimit !== undefined &&
            (await readAutomationUsage(soClient, input.automation_id)) >= dailyDispatchLimit;
        }
      }
      if (isManualAutomationRun && input.subject_type !== 'manual') {
        throw new Error(getManualRunSubjectMessage());
      }
      const subjectId = toSubjectId(input);
      const client = getInvestigationsClient(request, spaceId);
      const inputAlerts = input.context?.alerts;
      const contextProviders = isDailyLimitReached ? undefined : alertContextProviders;
      const fetchedAlerts =
        input.subject_type === 'alert' && !inputAlerts
          ? await resolveAlerts({
              subjectId,
              request,
              spaceId,
              getAlertsClient,
              getEpisodeLookup,
              enrich: contextProviders
                ? (snapshot, alert) =>
                    contextProviders.enrich({ snapshot, alert, spaceId, request })
                : undefined,
            })
          : undefined;
      const enrichedSuppliedAlert =
        input.subject_type === 'alert' && inputAlerts
          ? await resolveAlertWithContext({
              alertContextProviders: contextProviders,
              suppliedAlerts: inputAlerts,
              subjectId,
              request,
              spaceId,
              getAlertsClient,
              getEpisodeLookup,
              logger: context.logger,
            })
          : undefined;
      const alerts =
        fetchedAlerts ?? (enrichedSuppliedAlert ? [enrichedSuppliedAlert.alert] : undefined);
      const significantEventData = alerts?.flatMap((snapshot) =>
        snapshot.alert_version === 'v2' &&
        snapshot.source === SIGNIFICANT_EVENTS_ALERT_SOURCE &&
        snapshot.data
          ? [snapshot.data]
          : []
      )[0];
      const alertTitle = nonEmptyString(significantEventData?.title)?.slice(0, MAX_TITLE_LENGTH);
      const sourceWorkflowExecutionId = nonEmptyString(
        significantEventData?.workflow_execution_id
      )?.slice(0, MAX_ID_LENGTH);
      const title =
        input.title && input.title !== subjectId ? input.title : (alertTitle ?? input.title);
      const notifyLimitReached = (reason: LimitNoticeReason) =>
        notifyInvestigationNotStarted({
          getSoClient: () => getAutomationsSoClient(request, spaceId),
          getActions,
          request,
          spaceId,
          targets: getNotStartedNoticeTargets({
            slackThread: input.slack_thread,
            notificationDestinations: input.notificationDestinations,
          }),
          notice: { type: 'limit_reached', reason },
          settingsLocator,
          kibanaUrl,
          signal: context.abortSignal,
          logger: context.logger,
        });
      const buildStartContext = () => {
        if (enrichedSuppliedAlert && Array.isArray(inputAlerts)) {
          return {
            ...input.context,
            alerts: inputAlerts.map((alert, index) =>
              index === enrichedSuppliedAlert.index ? enrichedSuppliedAlert.alert : alert
            ),
          };
        }
        if (!alerts) return input.context;
        return {
          alerts,
          ...(sourceWorkflowExecutionId
            ? { source_workflow_execution_id: sourceWorkflowExecutionId }
            : {}),
        };
      };
      const startContext = buildStartContext();
      try {
        const result = await client.start(
          {
            subject: {
              type: input.subject_type,
              id: isManualAutomationRun ? DEFAULT_MANUAL_INVESTIGATION_SUBJECT_ID : subjectId,
              summary: toSubjectSummary(input, execution.triggeredBy, event),
            },
            title,
            trigger_type: isManualAutomationRun ? 'manual' : (input.trigger_type ?? 'automatic'),
            message: input.message,
            instructions:
              input.instructions ??
              (input.automation_id && input.subject_type === 'alert' ? input.message : undefined),
            context: startContext,
            timeout_seconds: input.timeout_seconds,
            notificationDestinations: input.notificationDestinations,
            slack_thread: input.slack_thread,
          },
          {
            automationBudget,
            automationId: input.automation_id,
            automationName,
            // A Slack thread subject means a Slack message started the run.
            entryPoint: input.subject_type === 'slack_thread' ? 'slack' : 'automation',
          }
        );
        return { output: result };
      } catch (error) {
        if (error instanceof AutomationDailyLimitReachedError) {
          context.logger.info(
            `Skipped investigation of ${input.subject_type}/${subjectId} for automation ${input.automation_id}: daily limit of ${error.limit} reached`
          );
          // Other subjects have no triggering alert: the client ignores any alerts they carry.
          const contextAlerts = input.context?.alerts;
          const suppliedAlerts = Array.isArray(contextAlerts)
            ? contextAlerts.filter(
                (alert): alert is Record<string, unknown> =>
                  alert != null && typeof alert === 'object' && !Array.isArray(alert)
              )
            : [];
          const alertIdentity =
            input.subject_type === 'alert'
              ? alertIdentityOf(spaceId, triggeringAlertOf(subjectId, alerts ?? suppliedAlerts))
              : {};
          const significantEventAlertId =
            alertIdentity.source_kind === 'significant_events'
              ? alertIdentity.fingerprint
              : undefined;
          telemetry.reportInvestigationSkipped({
            trigger: 'automation',
            origin: input.subject_type,
            automation_id: input.automation_id,
            skip_reason: 'automation_daily_limit',
            event_id:
              input.subject_type === 'significant_event' ? subjectId : significantEventAlertId,
            ...alertIdentity,
          });
          if (input.automation_id) {
            await notifyLimitReached({
              type: 'automation',
              automationId: input.automation_id,
              automationName: automationName ?? input.automation_id,
              limit: error.limit,
            });
          }
          return { output: { skip_reason: 'daily_limit' as const, daily_limit: error.limit } };
        }
        if (error instanceof InvestigationQuotaDeniedError) {
          context.logger.info(
            `Skipped investigation of ${input.subject_type}/${subjectId}: ${error.message}`
          );
          await notifyLimitReached({ type: 'quota', deniedBy: error.deniedBy, limit: error.limit });
          return { output: { skip_reason: 'investigation_limit' as const } };
        }
        throw error;
      }
    },
  });
