/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type {
  ActivityStep,
  AgentSession,
  OtelEventStep,
  ProcessStep,
  PromptStep,
  RunAlertRecord,
} from '../activity/types';
import { getAgentDisplayName } from '../utils';
import {
  describeToolReport,
  getProgramName,
  processKey,
  type ActionItem,
  type RecordRef,
} from './action_model';
import { buildTimelineEntries, describePermissionStep, type TimelineEntry } from './timeline_rows';
import * as t from './conversation_translations';

/**
 * One step of a conversation, in the order it happened: the launch, a prompt, a permission change or a tool call. A step is
 * something the conversation itself recorded, or the launch. A command Elastic Defend saw is a step only where there is no
 * conversation to list, or where something was detected on it.
 */
export interface ConversationStep {
  /** The action key where the step is an action, so a finding and a lead find it. */
  readonly key: string;
  readonly kind: 'launch' | 'prompt' | 'permission' | 'tool_call' | 'process';
  readonly time: string;
  readonly title: string;
  /** What follows the title in regular weight: how it was launched, the tool's outcome, what a change was for. */
  readonly note?: string;
  /** The whole command, on hover. */
  readonly hover?: string;
  /** A prompt's text. Absent when the prompt was recorded without it. */
  readonly text?: string;
  readonly action?: ActionItem;
  /** The record a step that is not an action rests on, which its one evidence row opens. */
  readonly sourceRecord?: RecordRef;
  /** The name of the process the launch's record is of. */
  readonly sourceName?: string;
  /** Set where the record is a process, though the step is not the launch: a prompt read from the launch's command line. */
  readonly sourceKind?: 'process';
  readonly alerts: readonly RunAlertRecord[];
  /** Every finding on the step, for its open view. */
  readonly findings: readonly PolicyFinding[];
  /** The alerts that were placed by matching command text, which is not exact. */
  readonly inexactAlertIds: ReadonlySet<string>;
  readonly isMock: boolean;
}

/** What a closed row says about each detection on it. */
export type DetectionRef =
  | { readonly kind: 'alert'; readonly alert: RunAlertRecord }
  | { readonly kind: 'finding'; readonly finding: PolicyFinding };

/** The detections a closed step names: its alerts, then its findings that still match. */
export const getStepDetections = ({ alerts, findings }: ConversationStep): DetectionRef[] => [
  ...alerts.map((alert): DetectionRef => ({ kind: 'alert', alert })),
  ...findings
    .filter(({ stillMatches }) => stillMatches)
    .map((finding): DetectionRef => ({ kind: 'finding', finding })),
];

export interface ProcessLines {
  readonly key: string;
  readonly time: string;
  readonly entry: Extract<TimelineEntry, { kind: 'process' | 'fold' }>;
  /** How many processes the entry stands for. */
  readonly count: number;
}

export interface ConversationModel {
  readonly steps: readonly ConversationStep[];
  /** Alerts no step could take. They are listed at the end and never at the top. */
  readonly notOnStep: readonly RunAlertRecord[];
  /** The process lines between the steps, hidden until asked for. */
  readonly processes: readonly ProcessLines[];
  readonly processCount: number;
}

const alertKey = ({ id, index }: RunAlertRecord): string => `${index ?? ''}:${id}`;
const asTime = (timestamp: string | undefined): number => Date.parse(timestamp ?? '');

const toRef = (step: { documentId?: string; index?: string }): RecordRef | undefined =>
  step.documentId && step.index ? { id: step.documentId, index: step.index } : undefined;

export const getLaunchNote = (
  session?: Pick<AgentSession, 'isHeadless' | 'permissionPromptsOff' | 'launchMode'>
): string | undefined => {
  if (!session) return undefined;
  if (session.isHeadless && session.permissionPromptsOff) return t.LAUNCH_HEADLESS_PROMPTS_OFF;
  if (session.isHeadless) return t.LAUNCH_HEADLESS;
  if (session.permissionPromptsOff) return t.LAUNCH_PROMPTS_OFF;
  return undefined;
};

/** What places an alert on a step exactly. The first that finds a step decides. */
export const placeAlert = (
  alert: RunAlertRecord,
  {
    prompts,
    toolCalls,
    permissions,
    processes,
  }: {
    prompts: ReadonlyMap<string, string>;
    toolCalls: ReadonlyMap<string, string>;
    permissions: ReadonlyArray<{ key: string; time: string; documentId?: string }>;
    /** The step each process belongs to, and whether it is the step itself or one a tool call ran. */
    processes: ReadonlyMap<string, { key: string; exact: boolean }>;
  }
): { key: string; exact: boolean } | undefined => {
  if (alert.eventName === 'user_prompt' && alert.promptId) {
    const key = prompts.get(alert.promptId);
    if (key) return { key, exact: true };
  }
  if (alert.toolCallId) {
    const key = toolCalls.get(alert.toolCallId);
    if (key) return { key, exact: true };
  }
  if (alert.eventName === 'permission_mode_changed') {
    const at = asTime(alert.eventTime);
    const step =
      permissions.find(({ documentId }) => !!documentId && alert.sourceIds?.includes(documentId)) ??
      permissions.find(({ time }) => !Number.isNaN(at) && asTime(time) === at);
    if (step) return { key: step.key, exact: true };
  }
  const process = alert.processEntityId ? processes.get(alert.processEntityId) : undefined;
  return process;
};

/**
 * The conversation as a list of steps, with every alert and finding on its own step. An alert a step can't take is kept apart,
 * never dropped.
 */
export const buildConversation = ({
  steps,
  items,
  alerts,
  findings,
  hostId,
  conversationId,
  agentName,
  session,
  firstPrompt,
}: {
  /** The prompt the launch's command line carries, for a conversation whose telemetry logged none. */
  firstPrompt?: string;
  steps: readonly ActivityStep[];
  items: readonly ActionItem[];
  alerts: readonly RunAlertRecord[];
  findings: readonly PolicyFinding[];
  hostId?: string;
  conversationId?: string;
  agentName: string;
  session?: Pick<AgentSession, 'isHeadless' | 'permissionPromptsOff' | 'launchMode' | 'root'>;
}): ConversationModel => {
  const findingsByKey = new Map<string, PolicyFinding[]>();
  findings.forEach((finding) =>
    findingsByKey.set(finding.actionKey, [...(findingsByKey.get(finding.actionKey) ?? []), finding])
  );
  const hasConversation = steps.some(
    ({ kind }) => kind === 'tool_call' || kind === 'prompt' || kind === 'otel_event'
  );
  const agentProcesses = steps.filter(
    (step): step is ProcessStep => step.kind === 'process' && step.isAgentProcess
  );
  const rootId = session?.root?.entityId;
  const launchProcess =
    agentProcesses.find(({ process }) => process.entityId === rootId) ?? agentProcesses[0];

  const draft: Array<Omit<ConversationStep, 'alerts' | 'inexactAlertIds'>> = [];
  if (launchProcess) {
    const key = processKey(launchProcess, hostId);
    draft.push({
      key,
      kind: 'launch',
      time: launchProcess.timestamp,
      title: t.LAUNCH_TITLE(getAgentDisplayName(agentName)),
      note: getLaunchNote(session),
      hover: launchProcess.process.commandLine,
      sourceRecord: toRef(launchProcess.process),
      sourceName: getProgramName(launchProcess.process.commandLine) ?? launchProcess.process.name,
      findings: findingsByKey.get(key) ?? [],
      isMock: false,
    });
  }
  const promptSteps = steps.filter((step): step is PromptStep => step.kind === 'prompt');
  promptSteps.forEach((step, index) => {
    draft.push({
      key: `prompt:${step.promptId ?? step.documentId ?? index}`,
      kind: 'prompt',
      time: step.timestamp,
      title: t.PROMPT_TITLE,
      text: step.text,
      sourceRecord: toRef(step),
      findings: [],
      isMock: step.isMock,
    });
  });
  if (promptSteps.length === 0 && firstPrompt && launchProcess) {
    draft.push({
      key: 'prompt:first',
      kind: 'prompt',
      time: launchProcess.timestamp,
      title: t.PROMPT_TITLE,
      text: firstPrompt,
      sourceRecord: toRef(launchProcess.process),
      sourceName: getProgramName(launchProcess.process.commandLine) ?? launchProcess.process.name,
      sourceKind: 'process',
      findings: [],
      isMock: false,
    });
  }
  const permissionSteps = steps.filter(
    (step): step is OtelEventStep =>
      step.kind === 'otel_event' && step.eventName === 'permission_mode_changed'
  );
  permissionSteps.forEach((step, index) => {
    const { title, note } = describePermissionStep(step.toMode);
    draft.push({
      key: `permission:${step.documentId ?? index}`,
      kind: 'permission',
      time: step.timestamp,
      title,
      note,
      sourceRecord: toRef(step),
      findings: [],
      isMock: step.isMock,
    });
  });
  // An action is a step where it is a tool call, or a command Defend saw where nothing else lists the conversation. A
  // command with something detected on it stays a step either way, so the detection can be opened.
  const stepActions = items.filter(
    (item) => !item.isLaunch && (item.kind === 'tool_call' || !hasConversation || countOn(item) > 0)
  );
  stepActions.forEach((item) => {
    draft.push({
      key: item.key,
      kind: item.kind,
      time: item.time,
      title: item.title,
      note: item.kind === 'tool_call' ? describeToolReport(item.report) : undefined,
      hover: item.argumentsText ?? item.title,
      action: item,
      findings: item.policyFindings,
      isMock: item.isMock,
    });
  });
  draft.sort((a, b) => asTime(a.time) - asTime(b.time));
  // The launch comes first however the clocks of the records compare.
  const launchAt = draft.findIndex(({ kind }) => kind === 'launch');
  if (launchAt > 0) draft.unshift(...draft.splice(launchAt, 1));

  // What each kind of alert is placed by.
  const prompts = new Map<string, string>();
  promptSteps.forEach((step, index) => {
    if (step.promptId) prompts.set(step.promptId, `prompt:${step.promptId ?? index}`);
  });
  const toolCalls = new Map<string, string>();
  stepActions.forEach((item) => {
    if (item.toolCallId) toolCalls.set(item.toolCallId, item.key);
  });
  const permissions = draft
    .filter(({ kind }) => kind === 'permission')
    .map(({ key, time, sourceRecord }) => ({ key, time, documentId: sourceRecord?.id }));
  const processes = new Map<string, { key: string; exact: boolean }>();
  const launchKey = draft.find(({ kind }) => kind === 'launch')?.key;
  if (launchKey) {
    agentProcesses.forEach(({ process }) =>
      processes.set(process.entityId, { key: launchKey, exact: true })
    );
  }
  stepActions.forEach((item) => {
    item.processEvents?.forEach(({ entityId }) => {
      if (!processes.has(entityId)) {
        processes.set(entityId, { key: item.key, exact: item.kind !== 'tool_call' });
      }
    });
    if (item.kind === 'process' && item.processEvent) {
      processes.set(item.processEvent.entityId, { key: item.key, exact: true });
    }
  });

  const byStep = new Map<string, Map<string, RunAlertRecord>>();
  const inexact = new Map<string, Set<string>>();
  const placed = new Set<string>();
  const put = (key: string, alert: RunAlertRecord, exact: boolean) => {
    const own = byStep.get(key) ?? new Map<string, RunAlertRecord>();
    own.set(alertKey(alert), alert);
    byStep.set(key, own);
    placed.add(alertKey(alert));
    if (!exact) inexact.set(key, (inexact.get(key) ?? new Set()).add(alert.id));
  };
  // The alerts an action already carries were placed by its processes.
  stepActions.forEach((item) =>
    item.alerts.forEach((alert) => put(item.key, alert, item.kind !== 'tool_call'))
  );
  alerts.forEach((alert) => {
    const found = placeAlert(alert, { prompts, toolCalls, permissions, processes });
    if (found) {
      const known = byStep.get(found.key)?.has(alertKey(alert));
      // An exact place outranks one made by matching command text.
      if (!known || found.exact) {
        put(found.key, alert, found.exact);
        if (found.exact) inexact.get(found.key)?.delete(alert.id);
      }
    }
  });

  const result = draft.map(
    (step): ConversationStep => ({
      ...step,
      alerts: [...(byStep.get(step.key)?.values() ?? [])].sort(
        (a, b) => asTime(a.eventTime ?? a.timestamp) - asTime(b.eventTime ?? b.timestamp)
      ),
      inexactAlertIds: inexact.get(step.key) ?? new Set(),
    })
  );
  const stepKeys = new Set(result.map(({ key }) => key));
  const notOnStep = alerts.filter((alert) => !placed.has(alertKey(alert)));

  // The processes between the steps: what Defend saw that is not a step, and not a tool call's own.
  const launchIds = new Set(agentProcesses.map(({ process }) => process.entityId));
  const lines: ProcessLines[] = buildTimelineEntries({
    steps,
    hostId,
    conversationId,
    alertSteps: new Map(),
  }).flatMap((entry): ProcessLines[] => {
    if (entry.kind === 'fold') {
      const rest = entry.processes.filter(
        ({ process }) => !stepKeys.has(`${hostId ?? ''}|${process.entityId}`)
      );
      return rest.length > 0
        ? [
            {
              key: entry.key,
              time: entry.time,
              entry: { ...entry, processes: rest },
              count: rest.length,
            },
          ]
        : [];
    }
    if (entry.kind === 'process') {
      return stepKeys.has(entry.actionKey) || launchIds.has(entry.step.process.entityId)
        ? []
        : [{ key: entry.key, time: entry.time, entry, count: 1 }];
    }
    return [];
  });
  return {
    steps: result,
    notOnStep,
    processes: lines,
    processCount: lines.reduce((sum, { count }) => sum + count, 0),
  };
};

const countOn = ({ policyFindings, alerts }: ActionItem): number =>
  policyFindings.filter(({ stillMatches }) => stillMatches).length + alerts.length;

/** The first line of the list: how many steps, and what was detected on how many of them. */
export const summarise = (
  steps: readonly ConversationStep[]
): { steps: number; alerts: number; findings: number; onSteps: number } => {
  const detections = steps.map((step) => getStepDetections(step));
  const alertIds = new Set(steps.flatMap(({ alerts }) => alerts.map(alertKey)));
  return {
    steps: steps.length,
    alerts: alertIds.size,
    findings: detections.reduce(
      (sum, list) => sum + list.filter(({ kind }) => kind === 'finding').length,
      0
    ),
    onSteps: detections.filter((list) => list.length > 0).length,
  };
};
