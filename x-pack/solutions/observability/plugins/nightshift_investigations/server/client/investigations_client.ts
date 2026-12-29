/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { badRequest } from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { toSlackPlainText } from '@kbn/connector-specs';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import {
  ExecutionStatus,
  ExecutionType,
  isSyncParentInvocation,
  TerminalExecutionStatuses,
} from '@kbn/workflows';
import {
  NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
  NIGHTSHIFT_INVESTIGATIONS_TRIGGER_SOURCE,
} from '@kbn/workflows/managed';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { AgentBuilderPluginStart, ConversationPublicClient } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import { isConversationNotFoundError, isZeroModelUsage } from '@kbn/agent-builder-common';
import type {
  Investigation as SharedInvestigation,
  InvestigationSubject as StoredInvestigationSubject,
  SlackSeenEvent,
  SlackThreadSubject,
} from '@kbn/agentic-investigations-plugin/common';
import {
  isInvestigationTitlePending,
  MAX_SLACK_SEEN_EVENTS,
  MAX_EVIDENCE_TEXT_LENGTH,
  MAX_SUBJECTS_PER_CONVERSATION,
  INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE,
  MAX_INVESTIGATION_RUN_FAILURE_TEXT_LENGTH,
  investigationRunFailedEventSchema,
} from '@kbn/agentic-investigations-plugin/common';
import { assertNever } from '@kbn/std';
import { MAX_TITLE_LENGTH, SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import {
  resolveNightshiftModelForRequest,
  type NightshiftInferenceFeatureEndpoints,
} from '@kbn/nightshift-ai';
import { UNKNOWN_ALERT_FIELD } from '../lib/alert_snapshot';
import {
  getDependencyUnavailableMessage,
  getInvestigationsUnavailableMessage,
  getNotRunAsInvestigatorMessage,
  getServiceAccountRequiredMessage,
} from '../routes/error_messages';
import { assertNightshiftSpace } from '../lib/assert_nightshift_space';
import { installAssistantAgent } from '../lib/install_assistant_agent';
import { installInvestigationAgent } from '../lib/install_investigation_agent';
import {
  validateNotificationDestination,
  type NotifiableInvestigation,
} from '../lib/notifications/notification_delivery';
import { investigationNotificationDestinationsSchema } from '../../common/schemas';
import type { InvestigationNotificationDestination } from '../../common/schemas';
import {
  isEntryPointExecution,
  isInvestigationWorkflowExecution,
} from '../lib/managed_workflows/is_investigation_workflow_execution';
import {
  getBoundInvestigationWorkflowId,
  getEntryPointServiceAccountId,
  isEntryPointReady,
} from '../lib/service_account/constants';
import type {
  AutomationBudget,
  InvestigationQuotaCallback,
  InvestigationQuotaResult,
  InvestigationQuotaTrigger,
} from '../types';
import type {
  AlertInvestigationContext,
  InvestigationAlertSnapshot,
  InvestigationContext,
  InvestigationSubject,
  InvestigationTriggerType,
  StartInvestigationRequest,
  StartInvestigationResponse,
} from '../../common';
import {
  alertInvestigationContextSchema,
  DEFAULT_INVESTIGATION_TRIGGER_TYPE,
  freeFormContextSchema,
} from '../../common';
import type { RecoveryWindow } from '../alert_outcomes/poll';
import type { AlertRef, TrackingRecord } from '../alert_outcomes/types';
import {
  buildAlertRecoveredFollowUpMessage,
  buildExternalAlertRecoveredFollowUpMessage,
  buildInvestigationMessage,
  buildInvestigationRoundMessage,
  type AlertRecoveredMessageInput,
} from './build_investigation_message';
import {
  InvestigationNotFoundError,
  InvestigationNotRetryableError,
  InvestigationFailureContextError,
  InvestigationQuotaDeniedError,
  InvalidInvestigationContextError,
  InvestigationUnavailableError,
} from './errors';
import {
  alertIdentityOf,
  triggeringAlertOf,
  type InvestigationEndedEvent,
  type InvestigationRunOutcome,
  type NightshiftTelemetryClient,
} from '../telemetry';
import { ModelUsageCollector } from '../lib/model_usage_collector';
import { MAX_AUTOMATION_INSTRUCTIONS_LENGTH } from '../../common/automation_limits';
import { evaluateInvestigationQuota } from './evaluate_investigation_quota';
import {
  findInvestigationConversation,
  findInvestigationConversations,
  getOrCreateInvestigationConversation,
  type InvestigationConversation,
} from './investigation_conversation';
import {
  buildFollowUpMessage,
  recoverSubjectsFromInputs,
  toSlackThreadKey,
  toSlackThreadPermalink,
  toStartSubjects,
  toAutomationVia,
  toSubjectKeys,
  withoutRecordedSubjects,
  type WorkflowSubjectInput,
} from './investigation_subjects';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v || undefined : undefined;
}

function asLifecycleCorrelationId(v: unknown): string | undefined {
  const value = asString(v)?.trim();
  return value && value.length <= 500 ? value : undefined;
}

const correlationFromContext = (context: unknown): LifecycleCorrelation => {
  if (!isPlainObject(context)) return {};
  return {
    event_id: asLifecycleCorrelationId(context.event_id),
    source_workflow_execution_id: asLifecycleCorrelationId(context.source_workflow_execution_id),
  };
};

/**
 * How a run started, as its `inputs.context` records it, for its started and ended events. Only
 * `start()` records the trigger type, so a recovery round reads as automatic. A Slack reply records
 * only its entry point, and its subject is the thread.
 */
const runStartOf = (
  context: Record<string, unknown>
): {
  entryPoint?: string;
  triggerType?: string;
  subjectType?: string;
  automationId?: string;
} => {
  const entryPoint = asString(context.entry_point);
  return {
    entryPoint,
    triggerType:
      asString(context.trigger_type) ?? (entryPoint === 'alert_recovery' ? 'automatic' : undefined),
    subjectType: asString(context.source) ?? (entryPoint === 'slack' ? 'slack_thread' : undefined),
    automationId: asString(context.nightshift_automation_id),
  };
};

/** The significant event behind a run: its subject, or the event whose alert triggered it. */
const significantEventIdOf = (
  subject: InvestigationSubject,
  alerts: InvestigationAlertSnapshot[]
): string | undefined => {
  if (subject.type === 'significant_event') return asLifecycleCorrelationId(subject.id);
  const data = alerts.flatMap((alert) =>
    alert.alert_version === 'v2' && alert.source === SIGNIFICANT_EVENTS_ALERT_SOURCE && alert.data
      ? [alert.data]
      : []
  )[0];
  return asLifecycleCorrelationId(data?.event_id);
};

/** `inputs.context.follow_up` of the investigation runs `followUpRecoveredAlert` starts. */
export const UNSUCCESSFUL_EXECUTION_STATUSES: readonly ExecutionStatus[] = [
  ExecutionStatus.FAILED,
  ExecutionStatus.TIMED_OUT,
  ExecutionStatus.CANCELLED,
];

export const ALERT_RECOVERED_FOLLOW_UP = 'alert_recovered';

/** An unsuccessful investigation run to report. */
export interface UnsuccessfulInvestigationRun {
  /** The execution the outcome is recorded and notified under. */
  execution: WorkflowExecutionDto;
  investigationId: string;
  /** The execution whose status and error explain the outcome. */
  cause: WorkflowExecutionDto;
}

/** How an investigation run started, recorded as `inputs.context.entry_point`. */
export type InvestigationEntryPoint = 'start_api' | 'automation' | 'slack' | 'alert_recovery';

const isAlertRecoveredFollowUp = (inputs: Record<string, unknown> | undefined): boolean => {
  const context = inputs?.context;
  return isPlainObject(context) && context.follow_up === ALERT_RECOVERED_FOLLOW_UP;
};

/** Keeps a derived summary to one readable line, since it is rendered as a list headline. */
const MAX_DERIVED_SUBJECT_SUMMARY_LENGTH = 200;

/**
 * A manual investigation's subject id is the placeholder `manual`, so the subject would carry no
 * description of the run. The prompt is the only thing that describes the run at this point, so
 * it stands in as the subject summary.
 */
const withDerivedSubjectSummary = (
  subject: InvestigationSubject,
  message: string
): InvestigationSubject => {
  if (subject.type !== 'manual' || subject.summary) {
    return subject;
  }

  const collapsed = message.replace(/\s+/g, ' ').trim();
  if (!collapsed) {
    return subject;
  }

  const summary =
    collapsed.length > MAX_DERIVED_SUBJECT_SUMMARY_LENGTH
      ? `${collapsed.slice(0, MAX_DERIVED_SUBJECT_SUMMARY_LENGTH - 1).trimEnd()}…`
      : collapsed;

  return { ...subject, summary };
};

/**
 * The question a manual or Slack run was started with, which stands in for its title when the run
 * fails before Agent Builder titles it, as the list already shows it. An alert's summary is not a
 * question, so an alert run has none.
 */
const questionOf = ([first]: WorkflowSubjectInput[]): string | undefined =>
  first && first.type !== 'alert' ? first.summary?.trim() || undefined : undefined;

const MAX_SLACK_THREAD_TITLE_LENGTH = 80;
const DEFAULT_SLACK_THREAD_TITLE = 'Slack investigation';

/** Response of POST /internal/nightshift/investigations/_slack_thread. */
export interface SlackThreadInvestigation {
  investigation_id: string;
  title: string;
  status_message_ts?: string;
  /** Another execution already handled this event, so the caller should not act on it again. */
  duplicate?: true;
}

/** A delivered Slack event and the workflow execution handling it. */
export interface SlackThreadEvent {
  eventId: string;
  executionId: string;
}

/**
 * The investigation's title is Agent Builder's to generate on the first round. Until it has, the
 * response's title is a headline from the thread's question.
 */
const toSlackThreadInvestigation = (
  { id, title }: InvestigationConversation,
  {
    statusMessageTs,
    question,
    duplicate,
  }: { statusMessageTs: string | undefined; question: string | undefined; duplicate: boolean }
): SlackThreadInvestigation => ({
  investigation_id: id,
  title: isInvestigationTitlePending(title) ? toSlackThreadTitle(question) : title,
  ...(statusMessageTs ? { status_message_ts: statusMessageTs } : {}),
  ...(duplicate && { duplicate: true }),
});

/** What one call of the Slack thread workflow records on the thread. */
interface SlackThreadActivity {
  statusMessageTs?: string;
  event?: SlackThreadEvent;
  /** Gives `event` back instead of recording it, when this execution was the one that recorded it. */
  releaseEvent?: boolean;
  /** Recorded once, so a thread recorded without a link gets one on its next call. */
  permalink?: string;
}

/** Whether an execution other than the one delivering `event` already handled it. */
const isDuplicateSlackEvent = (
  recorded: SlackThreadSubject | undefined,
  { event, releaseEvent }: SlackThreadActivity
): boolean =>
  event !== undefined &&
  !releaseEvent &&
  (recorded?.seen_events ?? []).some(
    (seen) => seen.event_id === event.eventId && seen.execution_id !== event.executionId
  );

/** The thread's handled events after `activity`, or undefined when they do not change. */
const toSeenEvents = (
  seen: SlackSeenEvent[],
  { event, releaseEvent }: SlackThreadActivity
): SlackSeenEvent[] | undefined => {
  if (!event) {
    return undefined;
  }
  if (releaseEvent) {
    const kept = seen.filter(
      (handled) => handled.event_id !== event.eventId || handled.execution_id !== event.executionId
    );
    return kept.length < seen.length ? kept : undefined;
  }
  if (seen.some((handled) => handled.event_id === event.eventId)) {
    return undefined;
  }
  return [...seen, { event_id: event.eventId, execution_id: event.executionId }].slice(
    -MAX_SLACK_SEEN_EVENTS
  );
};

/**
 * The thread subject's `slack` fields that change when it records `activity`, or undefined when
 * nothing changes. An event is remembered once, with the execution handling it; the oldest
 * remembered events make room.
 */
const toSlackThreadUpdate = (
  recorded: SlackThreadSubject | undefined,
  activity: SlackThreadActivity
): Pick<SlackThreadSubject, 'status_message_ts' | 'seen_events' | 'permalink'> | undefined => {
  const { statusMessageTs, permalink } = activity;
  const seenEvents = toSeenEvents(recorded?.seen_events ?? [], activity);
  const recordStatusMessage =
    statusMessageTs !== undefined && statusMessageTs !== recorded?.status_message_ts;
  const recordPermalink = permalink !== undefined && recorded?.permalink === undefined;
  if (!seenEvents && !recordStatusMessage && !recordPermalink) {
    return undefined;
  }
  return {
    ...(recordStatusMessage && { status_message_ts: statusMessageTs }),
    ...(seenEvents && { seen_events: seenEvents }),
    ...(recordPermalink && { permalink }),
  };
};

/** A headline from the thread's question. */
const toSlackThreadTitle = (text: string | undefined): string => {
  const collapsed = toSlackPlainText(text);
  if (!collapsed) {
    return DEFAULT_SLACK_THREAD_TITLE;
  }
  return collapsed.length > MAX_SLACK_THREAD_TITLE_LENGTH
    ? `${collapsed.slice(0, MAX_SLACK_THREAD_TITLE_LENGTH - 1).trimEnd()}…`
    : collapsed;
};

const MAX_SLACK_SUBJECT_SUMMARY_LENGTH = MAX_EVIDENCE_TEXT_LENGTH;

/** The subject an investigation's lifecycle events are attributed to. */
export interface LifecycleSubject {
  subject: Pick<InvestigationSubject, 'type' | 'id'>;
  triggerType: InvestigationTriggerType;
  /** When the subject joined the investigation. */
  startedAt: string;
}

export interface LifecycleCorrelation {
  event_id?: string;
  source_workflow_execution_id?: string;
}

/**
 * A lifecycle message's view of an investigation. Until Agent Builder titles it, the title is the
 * run's `title` input; its recommendations are the pending proposals.
 */
const toNotifiableInvestigation = (
  {
    id,
    title,
    title_pending: titlePending,
    metadata,
    impact,
    hypotheses,
    proposals,
  }: SharedInvestigation,
  fallbackTitle: string | undefined
): NotifiableInvestigation => ({
  investigation_id: id,
  title: titlePending ? (fallbackTitle ?? '') : title,
  ...(metadata.severity && { severity: metadata.severity }),
  ...(metadata.summary && { summary: metadata.summary }),
  ...(metadata.verdict && { verdict: metadata.verdict }),
  ...(impact && {
    impact: {
      ...(impact.summary && { summary: impact.summary }),
      entities: impact.entities.map(({ id: entityId, name }) => ({ name: name ?? entityId })),
    },
  }),
  ...(hypotheses?.hypotheses.length && {
    hypotheses: hypotheses.hypotheses.map(({ candidate, confidence, status, reason }) => ({
      candidate,
      confidence,
      status,
      ...(reason && { reason }),
    })),
  }),
  recommendations: proposals
    .filter(({ status }) => status === 'pending')
    .map(({ title: proposalTitle, impact: proposalImpact, confidence }) => ({
      title: proposalTitle,
      ...(proposalImpact && { impact: proposalImpact }),
      ...(confidence && { confidence }),
    })),
});

/**
 * Whether a run executes as the space's Nightshift agent account: the account its entry point is
 * bound to. The investigation workflow is installed globally, so anyone allowed to run workflows can
 * start it directly, as themselves; such a run must not act on an investigation.
 */
const runsAsInvestigator = (
  { effectiveIdentity }: { effectiveIdentity?: { type: string; id?: string } },
  agentServiceAccountId: string | undefined
): boolean =>
  agentServiceAccountId !== undefined &&
  effectiveIdentity?.type === 'service_account' &&
  effectiveIdentity.id === agentServiceAccountId;

type StoredWorkflow = NonNullable<
  Awaited<ReturnType<WorkflowsServerPluginSetup['management']['getWorkflow']>>
>;
type InstalledWorkflow = StoredWorkflow & {
  definition: NonNullable<StoredWorkflow['definition']>;
};

export interface NightshiftInvestigationsClientDeps {
  request: KibanaRequest;
  workflowsManagement?: WorkflowsServerPluginSetup;
  logger: Logger;
  /**
   * Explicit override for contexts where the request cannot carry space info (e.g. workflow step
   * definitions using getFakeRequest). See https://github.com/elastic/kibana/issues/284786.
   */
  spaceIdOverride?: string;
  agentBuilder?: AgentBuilderPluginStart;
  /** Stores investigations: subjects, claims, and the open-investigation lookup. */
  agenticInvestigations?: AgenticInvestigationsPluginStart;
  /** Passed through to `agents.ensure` so a pre-installed agent is hidden while unavailable. */
  agentAvailability: AgentAvailabilityConfig;
  /** Installs the assistant agent wherever the investigation agent is installed. */
  assistantEnabled?: boolean;
  investigationQuotaCallback?: InvestigationQuotaCallback;
  telemetry?: NightshiftTelemetryClient;
  inference?: InferenceServerStart;
  searchInferenceEndpoints?: NightshiftInferenceFeatureEndpoints;
  savedObjects?: CoreStart['savedObjects'];
  uiSettings?: CoreStart['uiSettings'];
  isAvailable: (connectorId?: string) => Promise<boolean>;
  isInfrastructureAvailable: () => Promise<boolean>;
  ensureFailureSweep?: () => Promise<void>;
  /** `xpack.security.serviceAccounts.enabled`; investigations only run as the service account. */
  isServiceAccountExecutionEnabled?: () => boolean;
}

export class NightshiftInvestigationsClient {
  private readonly request: KibanaRequest;
  private readonly workflowsManagement: WorkflowsServerPluginSetup | undefined;
  private readonly logger: Logger;
  private readonly spaceIdOverride?: string;
  private readonly agentBuilder?: AgentBuilderPluginStart;
  private readonly agenticInvestigations?: AgenticInvestigationsPluginStart;
  private readonly agentAvailability: AgentAvailabilityConfig;
  private readonly assistantEnabled: boolean;
  private readonly investigationQuotaCallback?: InvestigationQuotaCallback;
  private readonly telemetry?: NightshiftTelemetryClient;
  private readonly inference?: InferenceServerStart;
  private readonly searchInferenceEndpoints?: NightshiftInferenceFeatureEndpoints;
  private readonly savedObjects?: CoreStart['savedObjects'];
  private readonly uiSettings?: CoreStart['uiSettings'];
  private readonly ensureFailureSweep?: () => Promise<void>;
  private readonly checkAvailability: (connectorId?: string) => Promise<boolean>;
  private readonly checkInfrastructureAvailability: () => Promise<boolean>;
  private readonly isServiceAccountExecutionEnabled: () => boolean;

  constructor(deps: NightshiftInvestigationsClientDeps) {
    this.request = deps.request;
    this.ensureFailureSweep = deps.ensureFailureSweep;
    this.workflowsManagement = deps.workflowsManagement;
    this.logger = deps.logger;
    this.spaceIdOverride = deps.spaceIdOverride;
    this.agentBuilder = deps.agentBuilder;
    this.agenticInvestigations = deps.agenticInvestigations;
    this.agentAvailability = deps.agentAvailability;
    this.assistantEnabled = deps.assistantEnabled ?? false;
    this.investigationQuotaCallback = deps.investigationQuotaCallback;
    this.telemetry = deps.telemetry;
    this.inference = deps.inference;
    this.searchInferenceEndpoints = deps.searchInferenceEndpoints;
    this.savedObjects = deps.savedObjects;
    this.uiSettings = deps.uiSettings;
    this.checkAvailability = deps.isAvailable;
    this.checkInfrastructureAvailability = deps.isInfrastructureAvailable;
    this.isServiceAccountExecutionEnabled = deps.isServiceAccountExecutionEnabled ?? (() => false);
  }

  public isAvailable = (connectorId?: string): Promise<boolean> =>
    this.checkAvailability(connectorId);

  /**
   * Installs the investigation agent in a space. The assistant is ensured alongside it without
   * being awaited, so it cannot fail or slow down the investigation.
   */
  private installAgents = async (
    agentBuilder: AgentBuilderPluginStart,
    spaceId: string
  ): Promise<void> => {
    const availability = this.agentAvailability;
    if (this.assistantEnabled) {
      installAssistantAgent({ agentBuilder, spaceId, availability }).catch((err) => {
        this.logger.warn(`Failed to install assistant agent in space ${spaceId}: ${err.message}`);
      });
    }
    await installInvestigationAgent({ agentBuilder, spaceId, availability });
  };

  private getSpaceId(): string {
    return this.spaceIdOverride ?? this.request.spaceId;
  }

  /**
   * Validates the context against the contract for its subject type and composes the brief the
   * agent will read. Done here and not only in the route schema, because the workflow step
   * definition and the plugin start contract both reach `start` without passing through route
   * validation. Each branch parses with its own schema, so the alert brief is composed from a
   * value the schema has already vouched for rather than from a re-checked `unknown`.
   */
  private prepareAgentInput(
    subject: InvestigationSubject,
    message: string | undefined,
    context: InvestigationContext | AlertInvestigationContext
  ): { message: string; context: Record<string, unknown>; alerts: InvestigationAlertSnapshot[] } {
    if (subject.type === 'alert') {
      const parsed = alertInvestigationContextSchema.safeParse(context);
      if (!parsed.success) {
        throw new InvalidInvestigationContextError(subject.type, parsed.error);
      }
      // An alert investigation always gets the brief composed from its alert data — that is what
      // the alert context exists for. Every other subject keeps the caller-supplied message.
      return {
        message: buildInvestigationMessage(parsed.data),
        context: parsed.data,
        alerts: parsed.data.alerts,
      };
    }

    const parsed = freeFormContextSchema.safeParse(context);
    if (!parsed.success) {
      throw new InvalidInvestigationContextError(subject.type, parsed.error);
    }
    return {
      message: message ?? `Investigation requested for ${subject.type} ${subject.id}`,
      context: parsed.data,
      alerts: [],
    };
  }

  async start(
    {
      subject,
      title,
      trigger_type,
      message,
      instructions,
      timeout_seconds,
      connector_id,
      reasoning_level,
      context = {},
      notificationDestinations,
      slack_thread: slackThread,
    }: StartInvestigationRequest,
    {
      automationBudget,
      automationId,
      automationName,
      entryPoint,
    }: {
      automationBudget?: AutomationBudget;
      automationId?: string;
      /** Recorded on the subjects of a new investigation, so they show what triggered them. */
      automationName?: string;
      entryPoint: InvestigationEntryPoint;
    }
  ): Promise<StartInvestigationResponse> {
    // First, before anything is installed: the failure sweep workflow is ensured below, and the
    // agent installers further down would otherwise be what refuses, leaving a sweep workflow
    // behind in a space that cannot run an investigation anyway.
    await assertNightshiftSpace(this.getSpaceId());
    if (instructions !== undefined && instructions.length > MAX_AUTOMATION_INSTRUCTIONS_LENGTH) {
      throw badRequest(
        i18n.translate('xpack.nightshiftInvestigations.automations.instructionsTooLong', {
          defaultMessage: 'Instructions must be at most {max} characters.',
          values: { max: MAX_AUTOMATION_INSTRUCTIONS_LENGTH },
        })
      );
    }
    if (!(await this.checkInfrastructureAvailability())) {
      throw new InvestigationUnavailableError(getInvestigationsUnavailableMessage());
    }
    const { agentBuilder, agenticInvestigations } = this.requireWriteDeps();
    await this.ensureFailureSweep?.();
    if (!this.inference || !this.savedObjects || !this.uiSettings) {
      throw new InvestigationUnavailableError(getInvestigationsUnavailableMessage());
    }

    const parsedNotificationDestinations = investigationNotificationDestinationsSchema
      .optional()
      .parse(notificationDestinations);
    parsedNotificationDestinations?.forEach(validateNotificationDestination);

    const resolvedConnectorId = await resolveNightshiftModelForRequest({
      request: this.request,
      inference: this.inference,
      searchInferenceEndpoints: this.searchInferenceEndpoints,
      savedObjects: this.savedObjects,
      uiSettings: this.uiSettings,
      step: 'investigation',
      requestedId: connector_id,
    });

    const prepared = this.prepareAgentInput(subject, message, context);
    const resolvedSubject = withDerivedSubjectSummary(subject, prepared.message);

    const spaceId = this.getSpaceId();
    this.warnOnSpaceMismatch(spaceId);

    const workflow = await this.getInvestigationWorkflow(spaceId);

    const { alerts } = prepared;
    const alertIdentity = alertIdentityOf(spaceId, triggeringAlertOf(subject.id, alerts));
    const newInvestigationId = uuidv4();
    const subjects = toStartSubjects({
      subject: resolvedSubject,
      alerts,
      triggerType: trigger_type,
      investigationId: newInvestigationId,
      slackThread,
      via: toAutomationVia({ id: automationId, name: automationName }),
    });

    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const globalBudget = this.createGlobalBudget(trigger_type);
    // Both budgets give back only what this start charged, so releasing them again is harmless.
    const releaseBudgets = async () => {
      await this.releaseBudget(globalBudget);
      await this.releaseBudget(automationBudget);
    };
    let investigationId: string;
    let isFollowUp: boolean;
    let executionId: string;
    let claimedNew = false;
    // A start that fails before its workflow launches runs nothing, so it gives its slots back and
    // drops the claims it took: a retry then opens a new investigation, and is charged for it.
    try {
      const { id: resolvedId, recorded } = await this.resolveInvestigation({
        conversations,
        agenticInvestigations,
        subjects,
        newInvestigationId,
        // Only a start that opens a new investigation counts against the daily quotas:
        // a follow-up adds a round to an investigation that was already paid for.
        assertCanOpenNew: async () => {
          try {
            await this.assertQuotaForNewInvestigation(trigger_type, automationBudget, globalBudget);
          } catch (error) {
            if (error instanceof InvestigationQuotaDeniedError) {
              this.telemetry?.reportInvestigationSkipped({
                trigger: automationId ? 'automation' : 'manual',
                origin: subject.type,
                ...(automationId ? { automation_id: automationId } : {}),
                skip_reason: 'deployment_quota',
                event_id: significantEventIdOf(subject, alerts),
                ...alertIdentity,
              });
            }
            throw error;
          }
        },
      });
      investigationId = resolvedId;
      isFollowUp = investigationId !== newInvestigationId;
      claimedNew = !isFollowUp;
      if (isFollowUp) {
        await releaseBudgets();
      }

      // The `nightshift.ensureInvestigationAgent` workflow step is the general guarantee that the
      // agent exists wherever an investigation runs. This narrower install stays because the run
      // below executes the *stored* workflow definition, which predates that step until the managed
      // install has upgraded it — and that install is fire-and-forget. Deliberately without the
      // step's visibility retry: the workflow owns that, and this request path should not pay for it.
      await this.installAgents(agentBuilder, spaceId);

      const newSubjects = withoutRecordedSubjects(subjects, recorded);
      const newAlertIds = new Set(newSubjects.map(({ id }) => id));

      const roundMessage = isFollowUp
        ? buildFollowUpMessage({
            subject: resolvedSubject,
            message: prepared.message,
            alerts,
            newAlerts: alerts.filter(({ id }) => newAlertIds.has(id)),
          })
        : prepared.message;
      const inputs = {
        message: buildInvestigationRoundMessage({
          message: roundMessage,
          instructions,
          isSlackMessage: subject.type === 'slack_thread' && instructions !== undefined,
        }),
        // Kept as a workflow input for callers that read it off the run. Agent Builder titles the
        // investigation from the first round instead.
        ...(title ? { title } : {}),
        ...(connector_id?.trim() ? { connector_id: resolvedConnectorId } : {}),
        ...(reasoning_level ? { reasoning_level } : {}),
        investigation_id: investigationId,
        subjects: newSubjects,
        ...(parsedNotificationDestinations?.length
          ? { notificationDestinations: parsedNotificationDestinations }
          : {}),
        context: {
          ...prepared.context,
          nightshift_automation_id: automationId,
          is_follow_up: isFollowUp,
          source: resolvedSubject.type,
          [`${resolvedSubject.type}_id`]: resolvedSubject.id,
          trigger_type,
          entry_point: entryPoint,
          ...(resolvedSubject.summary ? { summary: resolvedSubject.summary } : {}),
        },
      };

      executionId = await this.runInvestigationWorkflow(workflow, spaceId, inputs, timeout_seconds);
    } catch (error) {
      if (claimedNew) {
        await this.releaseClaims(agenticInvestigations, newInvestigationId);
      }
      await releaseBudgets();
      throw error;
    }

    if (!isFollowUp) {
      await this.createAcceptedInvestigation({ conversations, investigationId, executionId });
    }

    const correlation = correlationFromContext(prepared.context);
    this.telemetry?.reportInvestigationStarted({
      investigation_id: investigationId,
      workflow_execution_id: executionId,
      trigger_type,
      entry_point: entryPoint,
      subject_type: resolvedSubject.type,
      is_follow_up: isFollowUp,
      automation_id: automationId,
      ...correlation,
      event_id: significantEventIdOf(resolvedSubject, alerts) ?? correlation.event_id,
      ...alertIdentity,
    });

    this.logger.info(
      `${isFollowUp ? 'Continued' : 'Started'} investigation "${investigationId}" for ${
        subject.type
      }/${subject.id}, execution_id=${executionId}`
    );

    return {
      investigation_id: investigationId,
      ...(automationId ? { execution_id: executionId } : {}),
    };
  }

  /**
   * Creates the conversation of a new investigation as soon as its start is accepted, with the
   * accepted run recorded, so the investigation is listed as in progress right away and the
   * subject claims point at an open investigation even while the run waits in a busy task queue.
   * Without it, a claim older than its pending window would look abandoned and the next start for
   * the same subject would open a second investigation. The run's `_ensure` step gets this
   * conversation and records the subjects. A failure here does not fail the start: the run creates
   * the conversation itself.
   */
  private async createAcceptedInvestigation({
    conversations,
    investigationId,
    executionId,
  }: {
    conversations: ConversationPublicClient;
    investigationId: string;
    executionId: string;
  }): Promise<void> {
    try {
      // Records the run in the creating write. If the run's `_ensure` step created the
      // conversation first, it already recorded itself, so there is nothing to add.
      await getOrCreateInvestigationConversation({
        conversations,
        id: investigationId,
        workflowExecutionId: executionId,
      });
    } catch (error) {
      this.logger.warn(
        `Could not create the conversation of investigation "${investigationId}" on start; its run creates it: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * Records a run on the investigation as soon as it is accepted, so the investigation reads as in
   * progress right away instead of when the run's `_ensure` step records itself a few seconds
   * later, and its failed state clears with it. A failure here does not fail the retry: the run
   * records itself.
   */
  private async recordAcceptedRun(
    conversations: ConversationPublicClient,
    { id, workflowExecutionIds }: InvestigationConversation,
    executionId: string
  ): Promise<void> {
    try {
      await conversations.patchMetadata(id, {
        workflow_execution_ids: [...workflowExecutionIds, executionId],
      });
    } catch (error) {
      this.logger.warn(
        `Could not record the retry run "${executionId}" on investigation "${id}"; the run records itself: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private async releaseClaims(
    agenticInvestigations: AgenticInvestigationsPluginStart,
    investigationId: string
  ): Promise<void> {
    try {
      await agenticInvestigations.getSubjectsClient(this.request).releaseClaims(investigationId);
    } catch (error) {
      this.logger.warn(
        `Could not release the subject claims of investigation "${investigationId}": ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private async releaseBudget(budget?: AutomationBudget): Promise<void> {
    try {
      await budget?.release();
    } catch (error) {
      this.logger.warn(
        `Could not release the investigation budget: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * The space's investigation entry point, which runs as the Nightshift agent service account.
   * Investigations only run through it: there is no fallback that runs as the caller.
   */
  private async getInvestigationWorkflow(spaceId: string): Promise<InstalledWorkflow> {
    const { workflowsManagement } = this.requireWriteDeps();
    if (!this.isServiceAccountExecutionEnabled()) {
      throw new InvestigationUnavailableError(getServiceAccountRequiredMessage());
    }
    const workflowId = getBoundInvestigationWorkflowId(spaceId);
    const workflow = await workflowsManagement.management.getWorkflow(
      workflowId,
      spaceId,
      this.request
    );
    if (!workflow?.definition || !isEntryPointReady(workflow)) {
      this.logger.warn(
        `Investigation workflow "${workflowId}" is not set up in space "${spaceId}"; an admin must enable the nightshift service account`
      );
      throw new InvestigationUnavailableError(getServiceAccountRequiredMessage());
    }
    return { ...workflow, definition: workflow.definition };
  }

  /**
   * Runs the space's entry point exactly as it is stored: a workflow bound to a service account
   * only runs its saved definition, so a caller's timeout travels as an input, which the entry
   * point applies to the step that runs the investigation.
   */
  private async runInvestigationWorkflow(
    workflow: InstalledWorkflow,
    spaceId: string,
    inputs: Record<string, unknown>,
    timeoutSeconds?: number
  ): Promise<string> {
    const { workflowsManagement } = this.requireWriteDeps();
    return workflowsManagement.management.runWorkflow(
      workflow,
      spaceId,
      timeoutSeconds === undefined ? inputs : { ...inputs, timeout_seconds: timeoutSeconds },
      this.request,
      // The entry point refuses runs it did not start.
      NIGHTSHIFT_INVESTIGATIONS_TRIGGER_SOURCE
    );
  }

  /** The daily limits for the trigger type and for all investigations. */
  private createGlobalBudget(triggerType: InvestigationQuotaTrigger): AutomationBudget {
    let release: InvestigationQuotaResult['release'];
    return {
      consume: async () => {
        const result = await evaluateInvestigationQuota({
          callback: this.investigationQuotaCallback,
          trigger: triggerType,
          logger: this.logger,
        });
        if (!result.allowed) {
          throw new InvestigationQuotaDeniedError(result.deniedBy ?? triggerType, result.limit);
        }
        release = result.release;
      },
      release: async () => {
        const pending = release;
        release = undefined;
        await pending?.();
      },
    };
  }

  /**
   * Charges the automation budget, then the global quota. A global denial releases the automation
   * budget, so a denied start never uses up the automation limit. A manual start has no
   * automation budget and is charged to the global quota only.
   */
  private async assertQuotaForNewInvestigation(
    triggerType: StartInvestigationRequest['trigger_type'],
    automationBudget: AutomationBudget | undefined,
    globalBudget: AutomationBudget
  ): Promise<void> {
    switch (triggerType) {
      case 'manual':
        await globalBudget.consume();
        return;
      case 'automatic': {
        await automationBudget?.consume();
        try {
          await globalBudget.consume();
        } catch (error) {
          await this.releaseBudget(automationBudget);
          throw error;
        }
        return;
      }
      default:
        assertNever(triggerType);
    }
  }

  /**
   * The investigation a start lands on. Any overlap with an open investigation the caller can
   * write continues the most recently updated one; otherwise the subjects are claimed for a new
   * investigation, so that of two concurrent starts for one subject the second continues the
   * first. Closed investigations never match.
   *
   * Only the conversation owner can record subjects or reopen an investigation, which the
   * workflow does as the identity it runs as (the caller's). An investigation the caller does not
   * own is therefore treated as no match and the start opens a new investigation; a claim held by
   * such an investigation does not block it. Deployments run starts under one service identity
   * so this does not happen there.
   */
  private async resolveInvestigation({
    conversations,
    agenticInvestigations,
    subjects,
    newInvestigationId,
    assertCanOpenNew,
  }: {
    conversations: ConversationPublicClient;
    agenticInvestigations: AgenticInvestigationsPluginStart;
    subjects: WorkflowSubjectInput[];
    newInvestigationId: string;
    /** Throws when this start may not open a new investigation. Runs before any claim. */
    assertCanOpenNew: () => Promise<void>;
  }): Promise<{ id: string; recorded: StoredInvestigationSubject[] }> {
    const newInvestigation = { id: newInvestigationId, recorded: [] };
    const keys = toSubjectKeys(subjects, newInvestigationId);
    if (keys.length === 0) {
      await assertCanOpenNew();
      return newInvestigation;
    }

    const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
    // An investigation holds at most MAX_SUBJECTS_PER_CONVERSATION subjects. Continuing a full one
    // would fail its run on recording the subjects, and every later overlapping start would land
    // on it again, so a full investigation is treated as no match.
    const withRoom = async (
      id: string
    ): Promise<{ id: string; recorded: StoredInvestigationSubject[] } | undefined> => {
      const recorded = await subjectsClient.listByConversationIds([id]);
      if (
        recorded.length + withoutRecordedSubjects(subjects, recorded).length >
        MAX_SUBJECTS_PER_CONVERSATION
      ) {
        this.logger.warn(
          `Investigation "${id}" shares a subject but has no room for more subjects; not continuing it`
        );
        return undefined;
      }
      return { id, recorded };
    };

    const open = await agenticInvestigations
      .getInvestigationsClient(this.request)
      .findOpenBySubjects(keys);
    const candidates = await findInvestigationConversations(
      conversations,
      open.map(({ id }) => id)
    );
    for (const candidate of candidates.filter(({ status }) => status === 'open')) {
      const target = await withRoom(candidate.id);
      if (target) {
        return target;
      }
    }

    // Charged before the claim, so a denied start claims nothing. A start that then loses the
    // claim to a concurrent one becomes a follow-up and releases both budgets. A failed claim
    // attempt rolls back what it took, and the caller gives back both budgets.
    await assertCanOpenNew();
    const claim = await subjectsClient.claimSubjects({
      conversationId: newInvestigationId,
      subjects: keys,
      isHolderOpen: async (conversationId) => {
        const [holder] = await findInvestigationConversations(conversations, [conversationId]);
        return holder?.status === 'open';
      },
    });
    if (claim.claimed) {
      return newInvestigation;
    }

    // The holder may not have its conversation yet: a concurrent start claimed the subjects and
    // its workflow creates the conversation. Continuing it then is right, since that workflow
    // runs before this one on the investigation's queue.
    const [holder] = await findInvestigationConversations(conversations, [claim.heldBy]);
    if (!holder) {
      return { id: claim.heldBy, recorded: [] };
    }
    if (holder.status === 'open') {
      return (await withRoom(holder.id)) ?? newInvestigation;
    }
    this.logger.warn(
      `Investigation "${claim.heldBy}" holds a subject of this start but is closed; starting a new one`
    );
    return newInvestigation;
  }

  /**
   * Gets or creates the investigation conversation for a run of the investigation workflow and
   * records the run's subjects on it. Called by the workflow's `_ensure` step, so every write to
   * the conversation happens as the identity the workflow runs as. The conversation id is the
   * investigation id: the `investigation_id` the run was started with, or, for a run started
   * without one, the run's own execution id. A run continuing an investigation that was closed
   * reopens it. Resolves to the conversation id, which the workflow's agent step continues.
   *
   * The run must be a live run of the investigation workflow that names this investigation, so a
   * caller cannot create or reopen an investigation without a run to work on it.
   */
  async ensureOrCreate(investigationId: string, executionId = investigationId): Promise<string> {
    return this.ensureInvestigationConversation(investigationId, executionId, true);
  }

  /**
   * Runs the investigation's latest run again, as a follow-up round on the same investigation:
   * the same request, subjects and context, with the failed run left on its record. It refuses an
   * investigation that is closed or whose latest run did not fail, so a retry never doubles a run
   * that is working. A follow-up adds a round to an investigation that was already paid for, so it
   * is not charged to the daily limits.
   *
   * The refusal is a check, not a claim: two retries that arrive together can both pass it, because
   * recording a run on the conversation has no compare-and-set. This is accepted. The workflow's
   * per-investigation `queue` concurrency runs the second after the first, so they never overlap
   * and the cost is one extra round.
   */
  async retry(investigationId: string): Promise<{ investigation_id: string }> {
    if (!(await this.checkInfrastructureAvailability())) {
      throw new InvestigationUnavailableError(getInvestigationsUnavailableMessage());
    }
    const { agentBuilder } = this.requireWriteDeps();
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const found = await findInvestigationConversation(conversations, investigationId);
    if (!found) throw new InvestigationNotFoundError(investigationId);
    const latestExecutionId = found.workflowExecutionIds.at(-1);
    if (found.status === 'closed' || !latestExecutionId) {
      throw new InvestigationNotRetryableError(investigationId);
    }

    const { execution, inputs } = await this.readInvestigationExecution(
      investigationId,
      latestExecutionId
    );
    if (!UNSUCCESSFUL_EXECUTION_STATUSES.includes(execution.status)) {
      throw new InvestigationNotRetryableError(investigationId);
    }

    const spaceId = this.getSpaceId();
    const workflow = await this.getInvestigationWorkflow(spaceId);
    await this.installAgents(agentBuilder, spaceId);
    const context = isPlainObject(inputs?.context) ? inputs.context : {};
    // The run is a follow-up: its investigation exists, and the failure handler must not report it
    // as one that could not be created.
    const executionId = await this.runInvestigationWorkflow(workflow, spaceId, {
      ...inputs,
      investigation_id: investigationId,
      context: { ...context, is_follow_up: true },
    });
    await this.recordAcceptedRun(conversations, found, executionId);
    // As the run it retries started, so its start joins its end, which reads the same context. A
    // run started some other way may lack these; a retry is the user's, so it reads as manual.
    const { entryPoint, triggerType, subjectType, automationId } = runStartOf(context);
    this.telemetry?.reportInvestigationStarted({
      investigation_id: investigationId,
      workflow_execution_id: executionId,
      trigger_type: triggerType ?? 'manual',
      entry_point: entryPoint ?? 'unknown',
      subject_type: subjectType ?? 'unknown',
      is_follow_up: true,
      ...(automationId ? { automation_id: automationId } : {}),
      ...correlationFromContext(context),
    });
    this.logger.info(
      `Retried investigation "${investigationId}" after execution "${latestExecutionId}", execution_id=${executionId}`
    );
    return { investigation_id: investigationId };
  }

  /** Records a failed run and its context without reopening a conversation the user has closed. */
  async ensureForFailure(
    investigationId: string,
    executionId: string,
    reason: string
  ): Promise<string> {
    return this.ensureInvestigationConversation(investigationId, executionId, false, reason);
  }

  private async ensureInvestigationConversation(
    investigationId: string,
    executionId: string,
    reopen: boolean,
    failureReason?: string
  ): Promise<string> {
    const { agentBuilder, agenticInvestigations } = this.requireWriteDeps();

    const { execution, inputs } = await this.readInvestigationExecution(
      investigationId,
      executionId
    );
    if (
      TerminalExecutionStatuses.includes(execution.status) &&
      (reopen || !UNSUCCESSFUL_EXECUTION_STATUSES.includes(execution.status))
    ) {
      throw new InvestigationNotFoundError(investigationId);
    }

    // Agent Builder titles the conversation on the run's first round; the run's `title` input, or
    // else its question, becomes its title only when the run fails before that (see
    // `titleUntitledInvestigation`).
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    // API-started and ensured runs already have conversations; recovery must not recreate them
    // after deletion. Alert recovery follow-ups also require the conversation to remain open.
    const hadConversation =
      (isPlainObject(inputs?.context) && typeof inputs.context.is_follow_up === 'boolean') ||
      execution.stepExecutions?.some(
        ({ stepId, status }) =>
          stepId === 'persist_investigation_started' && status === ExecutionStatus.COMPLETED
      );
    if (isAlertRecoveredFollowUp(inputs) || (!reopen && hadConversation)) {
      const found = await findInvestigationConversation(conversations, investigationId);
      if (!found || (isAlertRecoveredFollowUp(inputs) && found.status !== 'open')) {
        throw new InvestigationNotFoundError(investigationId);
      }
    }
    const conversation = await getOrCreateInvestigationConversation({
      conversations,
      id: investigationId,
      workflowExecutionId: executionId,
      // A raw workflow can fail before ensuring its agent, which conversation creation requires.
      ...(!reopen
        ? {
            beforeCreate: () => this.installAgents(agentBuilder, this.getSpaceId()),
          }
        : {}),
    });

    const subjects = recoverSubjectsFromInputs(inputs, investigationId);
    let failureEventError: Error | undefined;
    if (failureReason !== undefined) {
      await this.titleUntitledInvestigation(
        conversations,
        conversation,
        asString(inputs?.title) ?? questionOf(subjects)
      );
      failureEventError = await this.recordInvestigationRunFailure({
        conversations,
        conversationId: conversation.id,
        executionId,
        message: asString(inputs?.message),
        reason: failureReason,
        eventType:
          execution.status === ExecutionStatus.TIMED_OUT
            ? INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE
            : INVESTIGATION_RUN_FAILED_EVENT_TYPE,
      });
    }

    if (subjects.length > 0) {
      const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
      const recorded = conversation.created
        ? []
        : await subjectsClient.listByConversationIds([conversation.id]);
      const missing = withoutRecordedSubjects(subjects, recorded);
      // Starts never continue a full investigation, but a run started some other way may still
      // bring more subjects than fit. Record what fits rather than fail the run.
      const room = Math.max(MAX_SUBJECTS_PER_CONVERSATION - recorded.length, 0);
      if (missing.length > room) {
        this.logger.warn(
          `Investigation "${conversation.id}" has room for ${room} of ${missing.length} new subjects; recording the first ${room}`
        );
      }
      const recordable = missing.slice(0, room);
      if (recordable.length > 0) {
        await subjectsClient.upsertSubjects(conversation.id, recordable);
      }
    }

    // The run's execution id marks the investigation in progress while the run works on it.
    const { status, workflowExecutionIds } = conversation;
    const recordsExecution = !workflowExecutionIds.includes(executionId);
    const reopensConversation = reopen && status === 'closed';
    if (reopensConversation || recordsExecution) {
      await conversations.patchMetadata(conversation.id, {
        ...(reopensConversation ? { status: 'open' } : {}),
        ...(recordsExecution
          ? { workflow_execution_ids: [...workflowExecutionIds, executionId] }
          : {}),
      });
    }

    // Preserve subject recovery while allowing the sweep to retry a missing timeline entry.
    if (failureEventError) throw new InvestigationFailureContextError(failureEventError);
    return conversation.id;
  }

  /**
   * Gives an investigation whose run failed before Agent Builder titled it the title the run
   * started with, or its question, so lists show and search it by that instead of the placeholder.
   * Agent Builder titles only an untitled conversation, so this happens only on failure: a run that
   * succeeds keeps the title Agent Builder generates. A failure here is logged and does not fail
   * the caller.
   */
  private async titleUntitledInvestigation(
    conversations: ConversationPublicClient,
    { id, title }: InvestigationConversation,
    runTitle: string | undefined
  ): Promise<void> {
    const trimmed = runTitle?.trim() ?? '';
    if (!isInvestigationTitlePending(title) || trimmed.length === 0) {
      return;
    }
    try {
      // Cut, because a run started outside the start API may bring a longer title. With `converse`
      // access: the start creates the conversation as its caller (a user or the automations
      // account), while this runs as the agent account, which only converses in it, as it does for
      // every other write to a public investigation.
      await conversations.update(
        { id, title: trimmed.slice(0, MAX_TITLE_LENGTH) },
        { access: 'converse' }
      );
    } catch (error) {
      this.logger.warn(
        `Could not title failed investigation "${id}" with its run's title: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private async recordInvestigationRunFailure({
    conversations,
    conversationId,
    executionId,
    message,
    reason,
    eventType,
  }: {
    conversations: ConversationPublicClient;
    conversationId: string;
    executionId: string;
    message?: string;
    reason: string;
    eventType:
      | typeof INVESTIGATION_RUN_FAILED_EVENT_TYPE
      | typeof INVESTIGATION_RUN_TIMED_OUT_EVENT_TYPE;
  }): Promise<Error | undefined> {
    try {
      const existing = await conversations.get(conversationId);
      if (
        existing.events?.some(
          (event) =>
            event.type === eventType &&
            investigationRunFailedEventSchema.safeParse(event.data).data?.execution_id ===
              executionId
        )
      )
        return undefined;
      await conversations.addEvents({
        conversationId,
        events: [
          {
            type: eventType,
            data: investigationRunFailedEventSchema.parse({
              execution_id: executionId,
              request: message?.trim()
                ? message.slice(0, MAX_INVESTIGATION_RUN_FAILURE_TEXT_LENGTH)
                : undefined,
              reason: (
                reason.trim() ||
                i18n.translate('xpack.nightshiftInvestigations.failure.defaultReasonErrorMessage', {
                  defaultMessage: 'Investigation failed',
                })
              ).slice(0, MAX_INVESTIGATION_RUN_FAILURE_TEXT_LENGTH),
            }),
          },
        ],
      });
      return undefined;
    } catch (error) {
      this.logger.warn(
        `Could not record failure context for investigation "${conversationId}", execution "${executionId}": ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return error instanceof Error ? error : new Error(String(error));
    }
  }

  /**
   * What a notice needs for a failed run that has no investigation conversation to report through.
   * Resolves to undefined when the conversation exists, or for a follow-up round (including alert
   * recovery), which only runs on an existing investigation: if its conversation is gone, it was
   * deleted, and the run stays silent rather than claiming an investigation could not start. A new
   * investigation's `is_follow_up: false` is set before the start tries to create the conversation,
   * so it does not show that one was created. A failed lookup counts as no conversation, because it
   * usually fails for the same reason creation did.
   */
  async getNotCreatedNoticeContext(
    investigationId: string,
    executionId: string
  ): Promise<
    | {
        workflowId: string;
        notificationDestinations: InvestigationNotificationDestination[];
      }
    | undefined
  > {
    const { agentBuilder } = this.requireWriteDeps();
    const { execution, inputs } = await this.readInvestigationExecution(
      investigationId,
      executionId
    );
    if (
      isAlertRecoveredFollowUp(inputs) ||
      (isPlainObject(inputs?.context) && inputs.context.is_follow_up === true)
    ) {
      return undefined;
    }
    const exists = await agentBuilder.conversations
      .getScopedClient({ request: this.request })
      .then((conversations) => findInvestigationConversation(conversations, investigationId))
      .then((found) => found !== undefined)
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not look up investigation "${investigationId}": ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return false;
      });
    if (exists) return undefined;
    const notificationDestinations =
      investigationNotificationDestinationsSchema
        .optional()
        .parse(inputs?.notificationDestinations) ?? [];
    notificationDestinations.forEach(validateNotificationDestination);
    return {
      workflowId: execution.workflowId ?? NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
      notificationDestinations,
    };
  }

  /**
   * Reads a persisted unsuccessful investigation run under this request's space and permissions.
   * A space's entry point and the shared investigation it ran are one run, reported once, through
   * the entry point, under the shared investigation. Resolves to undefined when there is nothing
   * to report for this execution: the entry point reports it, or the investigation completed and
   * delivered its own outcome.
   */
  async getUnsuccessfulRun(executionId: string): Promise<UnsuccessfulInvestigationRun | undefined> {
    if (!executionId || executionId.length > 500) throw new InvestigationNotFoundError(executionId);
    const { execution, inputs } = await this.readInvestigationExecution(undefined, executionId);
    if (execution.isTestRun || !UNSUCCESSFUL_EXECUTION_STATUSES.includes(execution.status)) {
      throw new InvestigationNotFoundError(executionId);
    }
    const investigationId = asString(inputs?.investigation_id) ?? executionId;
    if (investigationId.length > 500) throw new InvestigationNotFoundError(executionId);
    const run = await this.resolveInvestigationEntryPoint(execution);
    if (run.id !== execution.id) return this.getUnsuccessfulRun(run.id);
    const child = isEntryPointExecution(execution)
      ? await this.readInvestigationChild(investigationId, execution.id)
      : undefined;
    if (!child) return { execution, investigationId, cause: execution };
    if (child.status === ExecutionStatus.COMPLETED) return undefined;
    if (!TerminalExecutionStatuses.includes(child.status)) {
      throw new Error(`Investigation execution ${child.id} has not finished yet`);
    }
    // The entry point's step timeout cancels the investigation, which then carries no reason.
    const parentTimedOut =
      execution.status === ExecutionStatus.TIMED_OUT || execution.error?.type === 'TimeoutError';
    return {
      execution: child,
      investigationId,
      cause: child.status === ExecutionStatus.CANCELLED && parentTimedOut ? execution : child,
    };
  }

  /** Resolves a shared run to its bound entry point when the entry point waits for it. */
  private async resolveInvestigationEntryPoint(
    execution: WorkflowExecutionDto
  ): Promise<WorkflowExecutionDto> {
    if (isEntryPointExecution(execution) || !isSyncParentInvocation(execution.context)) {
      return execution;
    }
    const { workflowsManagement } = this.requireWriteDeps();
    const parent = await workflowsManagement.management.getWorkflowExecution(
      execution.context.parentWorkflowExecutionId,
      this.getSpaceId(),
      { includeOutput: false, omitStepExecutions: true, request: this.request }
    );
    return parent?.spaceId === this.getSpaceId() && isEntryPointExecution(parent)
      ? parent
      : execution;
  }

  /** Resolves a delivery receipt's execution to the run ID recorded in automation history. */
  async getAutomationInvestigationRun(
    investigationId: string,
    executionId: string
  ): Promise<
    { automationId: string; investigationExecutionId: string; startedAt: string } | undefined
  > {
    const { execution, inputs } = await this.readInvestigationExecution(
      investigationId,
      executionId
    );
    const context = isPlainObject(inputs?.context) ? inputs.context : undefined;
    const automationId = asString(context?.nightshift_automation_id);
    if (!automationId) return;
    const run = await this.resolveInvestigationEntryPoint(execution);
    return { automationId, investigationExecutionId: run.id, startedAt: run.startedAt };
  }

  /** The latest shared investigation run a space's entry point started, if it started one. */
  private async readInvestigationChild(
    investigationId: string,
    parentExecutionId: string
  ): Promise<WorkflowExecutionDto | undefined> {
    const { workflowsManagement } = this.requireWriteDeps();
    const children = await workflowsManagement.management.getChildWorkflowExecutions(
      parentExecutionId,
      this.getSpaceId(),
      this.request
    );
    const latest = children.filter(isInvestigationWorkflowExecution).at(-1);
    if (!latest) return undefined;
    try {
      const { execution } = await this.readInvestigationExecution(
        investigationId,
        latest.executionId
      );
      return execution;
    } catch (error) {
      if (error instanceof InvestigationNotFoundError) return undefined;
      throw error;
    }
  }

  /** Prevents a delayed outcome from replacing the aggregate state of a newer investigation run. */
  async isLatestInvestigationRun(execution: WorkflowExecutionDto): Promise<boolean> {
    if (!execution.concurrencyGroupKey) return false;
    const { workflowsManagement } = this.requireWriteDeps();
    const { results } = await workflowsManagement.management.getWorkflowExecutions(
      {
        request: this.request,
        concurrencyGroupKey: execution.concurrencyGroupKey,
        executionTypes: [ExecutionType.PRODUCTION],
        omitStepRuns: true,
        sortField: 'createdAt',
        sortOrder: 'desc',
        size: 1,
      },
      this.getSpaceId()
    );
    return results[0]?.id === execution.id;
  }

  private async readInvestigationExecution(
    investigationId: string | undefined,
    executionId: string
  ) {
    const { workflowsManagement } = this.requireWriteDeps();
    const execution = await workflowsManagement.management.getWorkflowExecution(
      executionId,
      this.getSpaceId(),
      { includeOutput: false, request: this.request }
    );
    const inputs =
      isPlainObject(execution?.context) && isPlainObject(execution?.context.inputs)
        ? execution?.context.inputs
        : undefined;

    if (
      !execution ||
      execution.spaceId !== this.getSpaceId() ||
      !isInvestigationWorkflowExecution(execution) ||
      (investigationId !== undefined &&
        (asString(inputs?.investigation_id) ?? executionId) !== investigationId)
    ) {
      throw new InvestigationNotFoundError(investigationId ?? executionId);
    }
    const entryPoint = await workflowsManagement.management
      .getWorkflow(
        getBoundInvestigationWorkflowId(this.getSpaceId()),
        this.getSpaceId(),
        this.request
      )
      .catch(() => null);
    if (!runsAsInvestigator(execution, getEntryPointServiceAccountId(entryPoint))) {
      throw new InvestigationUnavailableError(getNotRunAsInvestigatorMessage());
    }
    return { execution, inputs };
  }

  /** Pipeline join keys from the run context; best-effort so a lifecycle event still emits when the read fails. */
  async getLifecycleCorrelation(
    investigationId: string,
    executionId: string
  ): Promise<LifecycleCorrelation> {
    let inputs: Record<string, unknown> | undefined;
    try {
      ({ inputs } = await this.readInvestigationExecution(investigationId, executionId));
    } catch (error) {
      this.logger.warn(
        `Could not read lifecycle correlation for investigation "${investigationId}" execution "${executionId}": ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return {};
    }
    return correlationFromContext(inputs?.context);
  }

  /**
   * Reports the end of an investigation run with its duration and the token usage of the round
   * it ran. Best-effort: a read that fails leaves its fields off, and nothing here throws.
   */
  async reportRunEnded(
    investigationId: string,
    executionId: string,
    outcome: InvestigationRunOutcome
  ): Promise<void> {
    if (!this.telemetry) {
      return;
    }
    const event: InvestigationEndedEvent = {
      investigation_id: investigationId,
      workflow_execution_id: executionId,
      outcome,
    };
    let runStartedAt: number | undefined;
    try {
      const { execution, inputs } = await this.readInvestigationExecution(
        investigationId,
        executionId
      );
      const context = isPlainObject(inputs?.context) ? inputs.context : {};
      const { entryPoint, triggerType, subjectType, automationId } = runStartOf(context);
      const parentExecutionId = isPlainObject(execution.context)
        ? asString(execution.context.parentWorkflowExecutionId)
        : undefined;
      runStartedAt = Date.parse(execution.startedAt);
      Object.assign(event, {
        ...(parentExecutionId ? { parent_workflow_execution_id: parentExecutionId } : {}),
        ...(Number.isNaN(runStartedAt) ? {} : { duration_ms: Date.now() - runStartedAt }),
        ...(triggerType ? { trigger_type: triggerType } : {}),
        ...(entryPoint ? { entry_point: entryPoint } : {}),
        ...(subjectType ? { subject_type: subjectType } : {}),
        // Replaced below by what the conversation shows, when it can be read. Alert recovery
        // rounds always continue an investigation but predate the flag.
        ...(typeof context.is_follow_up === 'boolean'
          ? { is_follow_up: context.is_follow_up }
          : entryPoint === 'alert_recovery'
            ? { is_follow_up: true }
            : {}),
        ...(automationId ? { automation_id: automationId } : {}),
      });
    } catch (error) {
      this.logger.debug(
        `Could not read run "${executionId}" of investigation "${investigationId}" for telemetry: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    if (runStartedAt !== undefined && !Number.isNaN(runStartedAt)) {
      const startedAtMs = runStartedAt;
      try {
        const { agentBuilder } = this.requireWriteDeps();
        const conversations = await agentBuilder.conversations.getScopedClient({
          request: this.request,
        });
        const { rounds } = await conversations.get(investigationId);
        // Runs that do not go through `start()` carry no follow-up flag, and every one of them
        // leaves its rounds on the conversation.
        event.is_follow_up = rounds.some(
          ({ started_at: startedAt }) => Date.parse(startedAt) < startedAtMs
        );
        // The run's agent round is the first one started after the run did. Taking the first
        // keeps a chat message sent right after the run out of its cost.
        const round = rounds.find(
          ({ started_at: startedAt }) => Date.parse(startedAt) >= startedAtMs
        );
        // An interrupted round has unknown usage, which zeros would report as free.
        if (round && !isZeroModelUsage(round.model_usage)) {
          const usage = new ModelUsageCollector();
          usage.addRound(round.model_usage);
          Object.assign(event, usage.summarize());
        }
      } catch (error) {
        this.logger.debug(
          `Could not read the round of run "${executionId}" for telemetry: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }

    this.telemetry.reportInvestigationEnded(event);
  }

  /**
   * What `nightshift.sendNotifications` needs for a lifecycle phase of a run: the investigation as
   * the shared query API reads it, its conversation, and the notification destinations the run was
   * started with. The run must be a run of the investigation workflow that works on this
   * investigation; a completed run may be replayed. The started phase merges the destinations into
   * the routing attachment, so follow-up runs can omit them.
   */
  async getInvestigationExecutionContext(
    investigationId: string,
    executionId: string
  ): Promise<{
    investigation: NotifiableInvestigation;
    conversationId: string;
    workflowId: string;
    notificationDestinations: InvestigationNotificationDestination[];
  }> {
    const { execution, inputs } = await this.readInvestigationExecution(
      investigationId,
      executionId
    );
    const notificationDestinations =
      investigationNotificationDestinationsSchema
        .optional()
        .parse(inputs?.notificationDestinations) ?? [];
    notificationDestinations.forEach(validateNotificationDestination);

    const investigation = await this.getSharedInvestigation(investigationId);

    return {
      investigation: toNotifiableInvestigation(investigation, asString(inputs?.title)),
      conversationId: investigation.id,
      workflowId: execution.workflowId ?? NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
      notificationDestinations,
    };
  }

  /** What a lifecycle message says about the investigation, outside any one execution. */
  async getNotifiableInvestigation(investigationId: string): Promise<NotifiableInvestigation> {
    return toNotifiableInvestigation(await this.getSharedInvestigation(investigationId), undefined);
  }

  async assertCanReadInvestigation(investigationId: string): Promise<void> {
    await this.getSharedInvestigationsClient()
      .assertCanRead(investigationId)
      .catch((error: unknown) => this.rethrowInvestigationReadError(investigationId, error));
  }

  private getSharedInvestigationsClient() {
    const { agenticInvestigations } = this.requireWriteDeps();
    return agenticInvestigations.getInvestigationsClient(this.request);
  }

  private async getSharedInvestigation(investigationId: string): Promise<SharedInvestigation> {
    return this.getSharedInvestigationsClient()
      .get(investigationId)
      .catch((error: unknown) => this.rethrowInvestigationReadError(investigationId, error));
  }

  private rethrowInvestigationReadError(investigationId: string, error: unknown): never {
    if (isConversationNotFoundError(error)) {
      throw new InvestigationNotFoundError(investigationId);
    }
    throw error;
  }

  /**
   * The investigation for a Slack thread, found by the thread's `slack_thread` subject (keyed by
   * the `slack:<T>:<C>:<ts>` origin key the Relay and Agent Builder use for Slack). Without
   * `create`, a
   * thread that has no investigation yet returns undefined. With `create`, the investigation is
   * created with that origin and the thread as its subject, as the identity that runs the Slack
   * workflow, which also runs the investigation workflow on it. `statusMessageTs` records the
   * thread's status message on the thread's subject. `event` records a delivered Slack event there
   * with the execution handling it; an event another execution already recorded comes back marked
   * `duplicate`, while the same execution asking again does not. `releaseEvent` removes this
   * execution's record of `event`, for a run that did not get to act on it. The Slack thread
   * workflow runs one call per thread at a time, so recording an event cannot race itself.
   */
  async findOrCreateSlackThread({
    workspace,
    channel,
    threadTs,
    text,
    create,
    statusMessageTs,
    event,
    releaseEvent,
  }: {
    workspace: string;
    channel: string;
    threadTs: string;
    text?: string;
    create: boolean;
    statusMessageTs?: string;
    event?: SlackThreadEvent;
    releaseEvent?: boolean;
  }): Promise<SlackThreadInvestigation | undefined> {
    const { agentBuilder, agenticInvestigations } = this.requireWriteDeps();
    const threadKey = toSlackThreadKey({ workspace, channel, threadTs });
    const subjectKey = { type: 'slack_thread' as const, id: threadKey };
    const activity: SlackThreadActivity = {
      statusMessageTs,
      event,
      releaseEvent,
      permalink: toSlackThreadPermalink({ workspace, channel, threadTs }),
    };
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
    const findThreadSubject = async (conversationId: string) =>
      (await subjectsClient.listByConversationIds([conversationId])).find(
        ({ subjectType, subjectId }) =>
          subjectType === subjectKey.type && subjectId === subjectKey.id
      );
    const isDuplicate = (recorded: SlackThreadSubject | undefined) =>
      isDuplicateSlackEvent(recorded, activity);

    const existing = await this.findSlackThreadInvestigation({
      conversations,
      agenticInvestigations,
      threadKey,
    });
    if (existing) {
      const threadSubject = await findThreadSubject(existing.id);
      const recorded = threadSubject?.slack;
      const response = {
        question: threadSubject?.summary,
        duplicate: isDuplicate(recorded),
      };
      const update = toSlackThreadUpdate(recorded, activity);
      if (!update) {
        return toSlackThreadInvestigation(existing, {
          ...response,
          statusMessageTs: recorded?.status_message_ts,
        });
      }
      await subjectsClient.upsertSubjects(existing.id, [
        { ...subjectKey, slack: { channel, thread_ts: threadTs, ...update } },
      ]);
      return toSlackThreadInvestigation(existing, {
        ...response,
        statusMessageTs: update.status_message_ts ?? recorded?.status_message_ts,
      });
    }

    if (!create) {
      return undefined;
    }
    if (!(await this.isAvailable())) {
      throw new InvestigationUnavailableError(getInvestigationsUnavailableMessage());
    }

    const spaceId = this.getSpaceId();
    await this.installAgents(agentBuilder, spaceId);

    // Of two concurrent creates for one thread, the second continues the first.
    const newInvestigationId = uuidv4();
    const claim = await subjectsClient.claimSubjects({
      conversationId: newInvestigationId,
      subjects: [subjectKey],
      isHolderOpen: async (conversationId) => {
        const [holder] = await findInvestigationConversations(conversations, [conversationId]);
        return holder?.status === 'open';
      },
    });
    const investigationId = claim.claimed ? newInvestigationId : claim.heldBy;

    const conversation = await getOrCreateInvestigationConversation({
      conversations,
      id: investigationId,
    });
    // The first create of the thread records it; a create that continues another reads it back.
    const threadSubject = conversation.created
      ? undefined
      : await findThreadSubject(conversation.id);
    const recorded = threadSubject?.slack;
    const update = toSlackThreadUpdate(recorded, activity);
    if (!threadSubject || update) {
      const summary = toSlackPlainText(text).slice(0, MAX_SLACK_SUBJECT_SUMMARY_LENGTH);
      await subjectsClient.upsertSubjects(conversation.id, [
        {
          ...subjectKey,
          ...(!threadSubject && {
            triggerType: 'manual' as const,
            ...(summary ? { summary } : {}),
          }),
          slack: { channel, thread_ts: threadTs, ...update },
        },
      ]);
    }
    return toSlackThreadInvestigation(conversation, {
      statusMessageTs: update?.status_message_ts ?? recorded?.status_message_ts,
      question: threadSubject?.summary ?? text,
      duplicate: isDuplicate(recorded),
    });
  }

  /**
   * Records `messageTs` as the status message of the investigation's `slack_thread` subject for
   * `channel` and `threadTs`, so the Slack thread workflow edits that message instead of posting
   * its own. A thread that already has a status message keeps it, and an investigation without
   * that thread records nothing.
   */
  async recordSlackThreadStatusMessage({
    investigationId,
    channel,
    threadTs,
    messageTs,
  }: {
    investigationId: string;
    channel: string;
    threadTs: string;
    messageTs: string;
  }): Promise<void> {
    const { agenticInvestigations } = this.requireWriteDeps();
    const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
    const thread = (await subjectsClient.listByConversationIds([investigationId])).find(
      ({ subjectType, slack }) =>
        subjectType === 'slack_thread' && slack?.channel === channel && slack.thread_ts === threadTs
    );
    if (!thread?.slack || thread.slack.status_message_ts) {
      return;
    }
    await subjectsClient.upsertSubjects(investigationId, [
      {
        type: 'slack_thread',
        id: thread.subjectId,
        slack: { channel, thread_ts: threadTs, status_message_ts: messageTs },
      },
    ]);
  }

  /**
   * Runs a recovery round on the open investigation holding a recovered alert, with a brief
   * asking whether the recovery confirms its root cause. Resolves to undefined, and runs nothing,
   * when no open investigation holds the alert: a recovery never starts an investigation, so it is
   * not charged to the automatic quota. The round waits in the investigation's queue and only
   * works on the investigation if it is still open when its turn comes; the returned execution
   * records what became of it.
   */
  async followUpRecoveredAlert(
    alertInput: Omit<AlertRecoveredMessageInput, 'snapshot'>
  ): Promise<{ investigation_id: string; execution_id: string } | undefined> {
    if (!(await this.checkInfrastructureAvailability())) {
      throw new InvestigationUnavailableError(getInvestigationsUnavailableMessage());
    }
    const { agenticInvestigations } = this.requireWriteDeps();
    const { alertUuid } = alertInput;
    const existing = await this.findOpenInvestigationHoldingAlert(alertUuid);
    if (!existing) {
      this.logger.debug(`No open investigation holds alert/${alertUuid}; no recovery round to run`);
      return undefined;
    }

    const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
    const alertSubject = (await subjectsClient.listByConversationIds([existing.id])).find(
      ({ subjectType, subjectId }) => subjectType === 'alert' && subjectId === alertUuid
    );
    const message = buildAlertRecoveredFollowUpMessage({
      ...alertInput,
      snapshot: alertSubject?.snapshot,
    });

    // The recovery context has no `alerts`, so the rule type travels on its own for online evals.
    // The step passes an empty string when the rule event has no type.
    const snapshotRuleType = alertSubject?.snapshot?.rule_type_id;
    const alertRuleType =
      alertInput.ruleTypeId ||
      (typeof snapshotRuleType === 'string' && snapshotRuleType !== UNKNOWN_ALERT_FIELD
        ? snapshotRuleType
        : '');

    const executionId = await this.queueAlertRecoveryRound({
      investigationId: existing.id,
      message,
      alertRuleType,
      subjectType: 'alert',
      alertSnapshot: alertSubject?.snapshot,
      alertLabel: `alert/${alertUuid}`,
    });
    return { investigation_id: existing.id, execution_id: executionId };
  }

  /**
   * Runs a recovery round for an alert Nightshift did not start, which polling found recovered.
   * Like {@link followUpRecoveredAlert} it never starts an investigation and is not charged to the
   * quota; it resolves to undefined, running nothing, when the investigation is closed. Throws when
   * the investigation cannot be read, since a missing one may only be unreadable to this caller.
   */
  async followUpExternalAlertRecovery(
    record: Pick<TrackingRecord, 'investigation_id' | 'subject_type'> & { ref: AlertRef },
    checkWindow: RecoveryWindow
  ): Promise<{ investigation_id: string; execution_id: string } | undefined> {
    if (!(await this.checkInfrastructureAvailability())) {
      throw new InvestigationUnavailableError('Investigations are not available');
    }
    const { agentBuilder } = this.requireWriteDeps();
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const investigation = await findInvestigationConversation(
      conversations,
      record.investigation_id
    );
    if (!investigation) {
      throw new InvestigationNotFoundError(record.investigation_id);
    }
    if (investigation.status !== 'open') {
      this.logger.debug(
        `Investigation "${record.investigation_id}" is not open; no recovery round to run`
      );
      return undefined;
    }
    const { ref } = record;
    const metadata = (key: string): string | undefined => {
      const value = ref.metadata[key];
      return typeof value === 'string' && value ? value : undefined;
    };
    const alertUuid = metadata('alert_uuid') ?? 'unknown';
    const executionId = await this.queueAlertRecoveryRound({
      investigationId: investigation.id,
      message: buildExternalAlertRecoveredFollowUpMessage({
        alertUuid,
        instanceId: metadata('instance_id'),
        ruleId: metadata('rule_id'),
        ruleName: metadata('rule_name'),
        ruleTypeId: metadata('rule_type_id'),
        alertStart: metadata('alert_start'),
        connectorId: ref.connector_id,
        ...checkWindow,
      }),
      alertRuleType: metadata('rule_type_id') ?? '',
      subjectType: record.subject_type ?? 'manual',
      alertLabel: `${ref.adapter} alert ${alertUuid}`,
    });
    return { investigation_id: investigation.id, execution_id: executionId };
  }

  /**
   * Queues a recovery round like any other follow-up: the investigation's queue, its notification
   * routing, no quota charge. `inputs.context` marks it as an alert recovery, so online evals run
   * the alert-outcome judges on it.
   */
  private async queueAlertRecoveryRound({
    investigationId,
    message,
    alertRuleType,
    subjectType,
    alertSnapshot,
    alertLabel,
  }: {
    investigationId: string;
    message: string;
    alertRuleType: string;
    subjectType: string;
    alertSnapshot?: Record<string, unknown>;
    alertLabel: string;
  }): Promise<string> {
    const spaceId = this.getSpaceId();
    this.warnOnSpaceMismatch(spaceId);
    const workflow = await this.getInvestigationWorkflow(spaceId);
    const executionId = await this.runInvestigationWorkflow(workflow, spaceId, {
      investigation_id: investigationId,
      message,
      context: {
        source: 'alert',
        follow_up: ALERT_RECOVERED_FOLLOW_UP,
        entry_point: 'alert_recovery' satisfies InvestigationEntryPoint,
        ...(alertRuleType ? { alert_rule_type: alertRuleType } : {}),
      },
    });
    this.telemetry?.reportInvestigationStarted({
      investigation_id: investigationId,
      workflow_execution_id: executionId,
      trigger_type: 'automatic',
      entry_point: 'alert_recovery',
      subject_type: subjectType,
      is_follow_up: true,
      ...alertIdentityOf(spaceId, alertSnapshot),
    });
    this.logger.info(
      `Requested a recovery round on investigation "${investigationId}" for ${alertLabel}, execution_id=${executionId}`
    );
    return executionId;
  }

  /**
   * The most recently updated open investigation that records the alert as a subject. Subjects are
   * recorded by an investigation's first run, so an investigation whose first run has not started
   * yet is not found.
   */
  private async findOpenInvestigationHoldingAlert(
    alertUuid: string
  ): Promise<InvestigationConversation | undefined> {
    const { agentBuilder, agenticInvestigations } = this.requireWriteDeps();
    const open = await agenticInvestigations
      .getInvestigationsClient(this.request)
      .findOpenBySubjects([{ type: 'alert', id: alertUuid }]);
    if (open.length === 0) return undefined;
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const candidates = await findInvestigationConversations(
      conversations,
      open.map(({ id }) => id)
    );
    return candidates.find(({ status }) => status === 'open');
  }

  /**
   * Claims the Slack thread a root notification started for the investigation, so a mention or
   * reply in it reaches the investigation. `externalConversationId` is the thread key the Relay
   * returned for the post. A thread another investigation holds is left with that one. Resolves to
   * whether the investigation now holds the thread. With the Slack `workspace`, the subject also
   * records a permalink to the thread; `summary` is what the subject shows for it.
   */
  async claimSlackThread({
    investigationId,
    externalConversationId,
    channel,
    threadTs,
    workspace,
    summary,
  }: {
    investigationId: string;
    externalConversationId: string;
    channel: string;
    threadTs: string;
    workspace?: string;
    summary?: string;
  }): Promise<boolean> {
    const { agentBuilder, agenticInvestigations } = this.requireWriteDeps();
    const conversations = await agentBuilder.conversations.getScopedClient({
      request: this.request,
    });
    const subjectsClient = agenticInvestigations.getSubjectsClient(this.request);
    const claim = await subjectsClient.claimSubjects({
      conversationId: investigationId,
      subjects: [{ type: 'slack_thread', id: externalConversationId }],
      isHolderOpen: async (conversationId) => {
        const [holder] = await findInvestigationConversations(conversations, [conversationId]);
        return holder?.status === 'open';
      },
    });
    if (!claim.claimed) {
      this.logger.warn(
        `Slack thread "${externalConversationId}" is held by investigation "${claim.heldBy}"; not claiming it for "${investigationId}"`
      );
      return false;
    }
    const permalink = workspace
      ? toSlackThreadPermalink({ workspace, channel, threadTs })
      : undefined;
    const subjectSummary = summary?.slice(0, MAX_SLACK_SUBJECT_SUMMARY_LENGTH);
    await subjectsClient.upsertSubjects(investigationId, [
      {
        type: 'slack_thread',
        id: externalConversationId,
        slack: { channel, thread_ts: threadTs, ...(permalink && { permalink }) },
        ...(subjectSummary && { summary: subjectSummary }),
      },
    ]);
    return true;
  }

  /**
   * The thread's investigation, found by its `slack_thread` subject: an open one if there is one,
   * otherwise a closed one.
   */
  private async findSlackThreadInvestigation({
    conversations,
    agenticInvestigations,
    threadKey,
  }: {
    conversations: ConversationPublicClient;
    agenticInvestigations: AgenticInvestigationsPluginStart;
    threadKey: string;
  }): Promise<InvestigationConversation | undefined> {
    const ids = await agenticInvestigations
      .getSubjectsClient(this.request)
      .findConversationIdsBySubjects([{ type: 'slack_thread', id: threadKey }]);
    const candidates = await findInvestigationConversations(conversations, ids);
    return candidates.find(({ status }) => status === 'open') ?? candidates[0];
  }

  /**
   * What lifecycle events attribute the investigation to: its first recorded subject, preferring
   * any other subject to a Slack thread the investigation also reports in. Undefined when it has
   * no subject.
   */
  async getLifecycleSubject(investigationId: string): Promise<LifecycleSubject | undefined> {
    const { agenticInvestigations } = this.requireWriteDeps();
    const subjects = await agenticInvestigations
      .getSubjectsClient(this.request)
      .listByConversationIds([investigationId]);
    const [first] = [...subjects].sort(
      (left, right) =>
        Number(left.subjectType === 'slack_thread') -
          Number(right.subjectType === 'slack_thread') ||
        left.createdAt.localeCompare(right.createdAt)
    );
    if (!first) {
      return undefined;
    }
    return {
      subject: { type: first.subjectType, id: first.subjectId },
      triggerType: first.triggerType ?? DEFAULT_INVESTIGATION_TRIGGER_TYPE,
      startedAt: first.createdAt,
    };
  }

  /**
   * The workflow runs in `spaceId`, but Agent Builder and agentic investigations take the space
   * from the request. A step's fake request carries the workflow's space, so the two agree; if a
   * request ever lacks it, matching and claims would happen in another space than the run.
   */
  private warnOnSpaceMismatch(spaceId: string): void {
    const requestSpaceId = this.request.spaceId;
    if (requestSpaceId !== undefined && requestSpaceId !== spaceId) {
      this.logger.warn(
        `Starting an investigation in space "${spaceId}" from a request scoped to space "${requestSpaceId}"; subjects are matched in the request's space`
      );
    }
  }

  private requireWriteDeps(): {
    workflowsManagement: WorkflowsServerPluginSetup;
    agentBuilder: AgentBuilderPluginStart;
    agenticInvestigations: AgenticInvestigationsPluginStart;
  } {
    if (!this.workflowsManagement) {
      throw new InvestigationUnavailableError(
        getDependencyUnavailableMessage('workflowsManagement')
      );
    }
    if (!this.agentBuilder) {
      throw new InvestigationUnavailableError(getDependencyUnavailableMessage('agentBuilder'));
    }
    if (!this.agenticInvestigations) {
      throw new InvestigationUnavailableError(
        getDependencyUnavailableMessage('agenticInvestigations')
      );
    }
    return {
      workflowsManagement: this.workflowsManagement,
      agentBuilder: this.agentBuilder,
      agenticInvestigations: this.agenticInvestigations,
    };
  }
}
