/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type {
  ActivityStep,
  ProcessStep,
  RunAlertRecord,
  ToolCallStep,
  ToolReport,
} from '../activity/types';
import { getPolicy } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getAgentDisplayName, getToolShellCommand, shortenCommand } from '../utils';
import { buildActivityRows } from './activity_rows';
import { RAN_COMMAND, REQUESTED_COMMAND } from './conversation_translations';

/** The exact record an action's evidence comes from. */
export interface RecordRef {
  readonly index: string;
  readonly id: string;
}

/**
 * One action: a tool call the vendor recorded, or a command Elastic Defend saw run. A tool call
 * keeps the processes it ran, which are matched from the command text and so are inferred. Every
 * finding on it, from a policy or from a Security alert, is listed on this one action.
 */
export interface ActionItem {
  /** The same key the policies use for the action, so a finding finds its action. */
  readonly key: string;
  readonly kind: 'tool_call' | 'process';
  readonly title: string;
  readonly time: string;
  readonly toolName?: string;
  readonly mcpServer?: string;
  /** The vendor's ID of the call, which an alert raised from the call's record carries. */
  readonly toolCallId?: string;
  /** The command or arguments as the source recorded them. */
  readonly argumentsText?: string;
  readonly report?: ToolReport & { readonly decision?: string };
  /** The vendor's record of the call. */
  readonly sourceRecord?: RecordRef;
  /** The Defend process event: the action itself for a command, or the process the call ran (inferred). */
  readonly processEvent?: ActionProcessRef;
  readonly processEvents?: readonly ActionProcessRef[];
  readonly policyFindings: readonly PolicyFinding[];
  readonly alerts: readonly RunAlertRecord[];
  readonly isMock: boolean;
  /** The AI tool's own launch process. It is an action only when a policy finding is keyed to it. */
  readonly isLaunch?: boolean;
}

interface ActionProcessRef extends RecordRef {
  readonly entityId: string;
  readonly name?: string;
  readonly inferred: boolean;
}

/** What is on an action that still counts: its findings that still match, and its alerts. */
export const countOnAction = ({ policyFindings, alerts }: ActionItem): number =>
  policyFindings.filter(({ stillMatches }) => stillMatches).length + alerts.length;

const MAX_TITLE = 90;

const cut = (text: string, length: number): string =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A plain title from the command: what the tool was asked to do, not the rule that fired on it. */
export const getActionTitle = ({
  toolName,
  command,
  mcpServer,
  observedProcess = false,
}: {
  toolName?: string;
  command?: string;
  mcpServer?: string;
  observedProcess?: boolean;
}): string => {
  if (command) {
    // The program and its arguments, without the directory it ran from. The whole command is on hover.
    const title = cut(oneLine(shortenCommand(command)), MAX_TITLE);
    return observedProcess ? RAN_COMMAND(title) : REQUESTED_COMMAND(title);
  }
  if (mcpServer) return `Called ${toolName ?? 'a tool'} on the ${mcpServer} MCP server`;
  return toolName ? `${toolName} call` : 'Tool call';
};

/** The title of a tool's launch: the tool the finding names, else the process the tool started as. */
export const getLaunchTitle = (tool: string | undefined): string =>
  tool ? `Launched ${getAgentDisplayName(tool)}` : 'Launched an AI tool';

/**
 * The program a command line runs, as a lead names it: its first word without the directory. The process's own name can
 * be a version, as Claude Code's is.
 */
export const getProgramName = (commandLine: string | undefined): string | undefined => {
  const [program] = shortenCommand(commandLine ?? '').split(/\s/);
  return program || undefined;
};

const processRef = (step: ProcessStep) =>
  step.process.documentId && step.process.index
    ? {
        index: step.process.index,
        id: step.process.documentId,
        entityId: step.process.entityId,
        name: getProgramName(step.process.commandLine) ?? step.process.name,
        inferred: false,
      }
    : undefined;

const toolArguments = (step: ToolCallStep): string | undefined =>
  step.toolInput ?? step.toolParameters ?? step.commandLine;

export const toolCallKey = (step: ToolCallStep, hostId?: string): string =>
  step.conversationId && step.toolCallId
    ? `${step.conversationId}|${step.toolCallId}`
    : `${step.index ?? hostId ?? ''}|${step.documentId ?? step.timestamp}`;

export const processKey = (step: ProcessStep, hostId?: string): string =>
  `${hostId ?? ''}|${step.process.entityId}`;

/**
 * The actions of a session, from the steps its sources supplied: tool calls and the commands Defend
 * saw. A prompt or a lifecycle event is not an action. Newest last, as the steps are.
 */
export const buildActionItems = ({
  steps,
  hostId,
  conversationId,
  findings,
  alertsByProcess,
}: {
  steps: readonly ActivityStep[];
  hostId?: string;
  conversationId?: string;
  findings: readonly PolicyFinding[];
  alertsByProcess: ReadonlyMap<string, readonly RunAlertRecord[]>;
}): ActionItem[] => {
  const findingsByKey = new Map<string, PolicyFinding[]>();
  findings.forEach((finding) =>
    findingsByKey.set(finding.actionKey, [...(findingsByKey.get(finding.actionKey) ?? []), finding])
  );
  const alertsOf = (steps2: readonly ProcessStep[]): RunAlertRecord[] => [
    ...new Map(
      steps2
        .flatMap(({ process }) => alertsByProcess.get(process.entityId) ?? [])
        .map((a) => [a.id, a])
    ).values(),
  ];
  return buildActivityRows(steps).flatMap((row): ActionItem[] => {
    if (row.kind === 'tool_call') {
      const { step } = row;
      const key = toolCallKey(
        { ...step, conversationId: step.conversationId ?? conversationId },
        hostId
      );
      const processes = [...(row.shell ? [row.shell] : []), ...row.children];
      const process = row.children[0] ?? row.shell;
      const ref = process && processRef(process);
      return [
        {
          key,
          kind: 'tool_call',
          title: getActionTitle({
            toolName: step.toolName,
            command: step.commandLine,
            mcpServer: step.mcpServer,
            observedProcess: processes.length > 0,
          }),
          time: step.timestamp,
          toolName: step.toolName,
          mcpServer: step.mcpServer,
          toolCallId: step.toolCallId,
          argumentsText: toolArguments(step),
          report: {
            success: step.success,
            error: step.error,
            outcome: step.outcome,
            durationMs: step.durationMs,
            decision: step.decision,
          },
          sourceRecord:
            step.documentId && step.index ? { index: step.index, id: step.documentId } : undefined,
          processEvent: ref ? { ...ref, inferred: true } : undefined,
          processEvents: processes.flatMap((processStep) => {
            const processRecord = processRef(processStep);
            return processRecord ? [{ ...processRecord, inferred: true }] : [];
          }),
          policyFindings: findingsByKey.get(key) ?? [],
          alerts: alertsOf(processes),
          isMock: step.isMock,
        },
      ];
    }
    const { step } = row;
    if (step.kind !== 'process') return [];
    // The tool's own launch is not a command it ran, so it is left out, unless a finding is keyed to it.
    const launchFindings = step.isAgentProcess
      ? findingsByKey.get(processKey(step, hostId))
      : undefined;
    if (launchFindings?.length) {
      const ref = processRef(step);
      return [
        {
          key: processKey(step, hostId),
          kind: 'process',
          title: getLaunchTitle(launchFindings[0].tool ?? step.process.name),
          time: step.timestamp,
          argumentsText: step.process.commandLine,
          processEvent: ref,
          policyFindings: launchFindings,
          alerts: alertsOf([step]),
          isMock: false,
          isLaunch: true,
        },
      ];
    }
    if (step.isAgentProcess || step.isSetup) return [];
    const command =
      getToolShellCommand(step.process.commandLine) ??
      step.process.commandLine ??
      step.process.name;
    const key = processKey(step, hostId);
    return [
      {
        key,
        kind: 'process',
        title: getActionTitle({ command, observedProcess: true }),
        time: step.timestamp,
        argumentsText: step.process.commandLine,
        processEvent: processRef(step),
        policyFindings: findingsByKey.get(key) ?? [],
        alerts: alertsOf([step]),
        isMock: false,
      },
    ];
  });
};

/** How the three outcomes of an action read, kept apart: what the tool reported, the process exit code, the target. */
export const describeToolReport = (report: ActionItem['report']): string => {
  if (!report) return 'The source reported no outcome';
  if (report.success === false || report.outcome === 'failure') {
    return report.error ? `Failed: ${report.error}` : 'Failed';
  }
  if (report.success === true || report.outcome === 'success') return 'Succeeded';
  if (report.decision === 'reject') return 'Rejected before it ran';
  return 'The source reported no outcome';
};

const SEVERITY_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3, critical: 4 };

/** The highest severity on an action, among its alerts and the policies of the findings that still match. */
export const getActionSeverity = ({ alerts, policyFindings }: ActionItem): string | undefined =>
  [
    ...alerts.map(({ severity }) => severity),
    ...policyFindings
      .filter(({ stillMatches }) => stillMatches)
      .map(({ policyId }) => getPolicy(policyId)?.severity),
  ]
    .filter((severity): severity is string => !!severity)
    .sort(
      (a, b) => (SEVERITY_RANK[b.toLowerCase()] ?? 0) - (SEVERITY_RANK[a.toLowerCase()] ?? 0)
    )[0];
