/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ProcessStep, RunAlertRecord, ToolCallStep, ActivityStep } from '../activity/types';
import { buildActivityRows } from './activity_rows';
import { processKey, toolCallKey } from './action_model';

export type TimelineEntry =
  | { readonly kind: 'prompt'; readonly key: string; readonly time: string; readonly text?: string }
  | {
      readonly kind: 'permission';
      readonly key: string;
      readonly time: string;
      readonly words: string;
    }
  | { readonly kind: 'event'; readonly key: string; readonly time: string; readonly label: string }
  | {
      readonly kind: 'tool_call';
      readonly key: string;
      readonly time: string;
      /** The key the Overview's action for this call has, so "Timeline" from it lands here. */
      readonly actionKey: string;
      readonly step: ToolCallStep;
      readonly children: readonly ProcessStep[];
      /** The tool shell the call ran in, whose alerts show on the call. */
      readonly shell?: ProcessStep;
    }
  | {
      readonly kind: 'process';
      readonly key: string;
      readonly time: string;
      readonly actionKey: string;
      readonly step: ProcessStep;
      readonly alerts: readonly RunAlertRecord[];
    }
  | {
      readonly kind: 'fold';
      readonly key: string;
      readonly time: string;
      readonly processes: readonly ProcessStep[];
      readonly actionKeys: readonly string[];
    };

const MODES: Readonly<Record<string, string>> = {
  bypassPermissions: i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modeBypass',
    {
      defaultMessage: 'Permission prompts turned off for this conversation.',
    }
  ),
  default: i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modeDefault',
    {
      defaultMessage: 'Permission prompts turned on for this conversation.',
    }
  ),
  acceptEdits: i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modeAcceptEdits',
    {
      defaultMessage: 'File edits are accepted without asking.',
    }
  ),
  plan: i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modePlan', {
    defaultMessage: 'Plan mode: no changes are made until the plan is approved.',
  }),
};

/**
 * A permission mode change in words, from what the record says changed. A mode the page has no wording for is quoted
 * as the record gives it, and a record that names none says only that the mode changed.
 */
export const describePermissionChange = (toMode?: string): string =>
  !toMode
    ? i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modeUnknown', {
        defaultMessage: "The permission mode changed. The record doesn't say to what.",
      })
    : (MODES[toMode] ??
      i18n.translate('xpack.securitySolution.entityAnalytics.aiSecurity.timeline.modeOther', {
        defaultMessage: 'The permission mode changed to “{mode}”.',
        values: { mode: toMode },
      }));

/** A permission change for its row: the title, and in regular weight what it was for where the record says. */
export const describePermissionStep = (toMode?: string): { title: string; note?: string } => {
  const forConversation = i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.forThisConversation',
    { defaultMessage: 'for this conversation' }
  );
  switch (toMode) {
    case 'bypassPermissions':
      return {
        title: i18n.translate(
          'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.stepBypass',
          { defaultMessage: 'Permission prompts turned off' }
        ),
        note: forConversation,
      };
    case 'default':
      return {
        title: i18n.translate(
          'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.stepDefault',
          { defaultMessage: 'Permission prompts turned on' }
        ),
        note: forConversation,
      };
    case undefined:
      return {
        title: i18n.translate(
          'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.stepUnknown',
          { defaultMessage: 'Permission mode changed' }
        ),
        note: i18n.translate(
          'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.stepUnknownNote',
          { defaultMessage: "The record doesn't say to what" }
        ),
      };
    default:
      return { title: describePermissionChange(toMode).replace(/\.$/, '') };
  }
};

const EVENT_LABELS: Readonly<Record<string, string>> = {
  mcp_server_connection: i18n.translate(
    'xpack.securitySolution.entityAnalytics.aiSecurity.timeline.mcpConnected',
    {
      defaultMessage: 'MCP server connected',
    }
  ),
};

/**
 * What the Timeline shows, in order. The conversation's own events lead: a prompt, a tool call with the processes it
 * started under it, and a permission change. Elastic Defend's other processes recede, and a run of them with no
 * conversation event between folds into one entry. A process that raised an alert, or the agent's own, stays on its own.
 */
export const buildTimelineEntries = ({
  steps,
  hostId,
  conversationId,
  alertSteps,
}: {
  steps: readonly ActivityStep[];
  hostId?: string;
  conversationId?: string;
  alertSteps: ReadonlyMap<string, readonly RunAlertRecord[]>;
}): TimelineEntry[] => {
  const entries: TimelineEntry[] = [];
  let pending: ProcessStep[] = [];
  const flush = () => {
    if (pending.length === 1) {
      const [step] = pending;
      entries.push({
        kind: 'process',
        key: `process-${step.process.entityId}`,
        time: step.timestamp,
        actionKey: processKey(step, hostId),
        step,
        alerts: [],
      });
    } else if (pending.length > 1) {
      entries.push({
        kind: 'fold',
        key: `fold-${pending[0].process.entityId}`,
        time: pending[0].timestamp,
        processes: pending,
        actionKeys: pending.map((step) => processKey(step, hostId)),
      });
    }
    pending = [];
  };
  buildActivityRows(steps).forEach((row, index) => {
    if (row.kind === 'tool_call') {
      const call = row.step;
      flush();
      entries.push({
        kind: 'tool_call',
        key: `tool-${index}-${call.timestamp}`,
        time: call.timestamp,
        actionKey: toolCallKey(
          { ...call, conversationId: call.conversationId ?? conversationId },
          hostId
        ),
        step: call,
        children: row.children,
        shell: row.shell,
      });
      return;
    }
    const { step } = row;
    if (step.kind === 'process') {
      const alerts = alertSteps.get(step.process.entityId) ?? [];
      if (step.isAgentProcess || alerts.length > 0) {
        flush();
        entries.push({
          kind: 'process',
          key: `process-${step.process.entityId}`,
          time: step.timestamp,
          actionKey: processKey(step, hostId),
          step,
          alerts,
        });
      } else {
        pending.push(step);
      }
    } else if (step.kind === 'prompt') {
      flush();
      entries.push({
        kind: 'prompt',
        key: `prompt-${index}`,
        time: step.timestamp,
        text: step.text,
      });
    } else if (step.kind === 'otel_event') {
      flush();
      entries.push(
        step.eventName === 'permission_mode_changed'
          ? {
              kind: 'permission',
              key: `permission-${index}`,
              time: step.timestamp,
              words: describePermissionChange(step.toMode),
            }
          : {
              kind: 'event',
              key: `event-${index}`,
              time: step.timestamp,
              label: `${EVENT_LABELS[step.eventName ?? ''] ?? step.eventName ?? ''}${
                step.mcpServer ? ` (${step.mcpServer})` : ''
              }`,
            }
      );
    }
  });
  flush();
  return entries;
};

/** The command lines of a fold with a count for each one that repeats, most repeated first. */
export const collapseRepeats = (
  processes: readonly ProcessStep[]
): Array<{ readonly commandLine: string; readonly count: number; readonly name?: string }> => {
  const groups = new Map<string, { commandLine: string; count: number; name?: string }>();
  processes.forEach(({ process }) => {
    const commandLine = (process.commandLine ?? process.name ?? '').replace(/\s+/g, ' ').trim();
    const known = groups.get(commandLine);
    groups.set(commandLine, {
      commandLine,
      count: (known?.count ?? 0) + 1,
      name: known?.name ?? process.name,
    });
  });
  return [...groups.values()];
};

/** The name most of a fold's processes share, to say what the fold mostly is. */
export const getMostCommonName = (processes: readonly ProcessStep[]): string | undefined => {
  const counts = new Map<string, number>();
  processes.forEach(({ process }) => {
    if (process.name) counts.set(process.name, (counts.get(process.name) ?? 0) + 1);
  });
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};
