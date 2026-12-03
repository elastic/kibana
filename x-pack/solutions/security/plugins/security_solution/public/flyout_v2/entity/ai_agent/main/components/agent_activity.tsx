/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiLink,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { PreferenceFormattedDate } from '../../../../../common/components/formatted_date';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { FLYOUT_ORIGIN } from '../../../../../common/lib/telemetry';
import {
  useAiAgentSessionCommands,
  useAiAgentSessionDetail,
  useAiAgentSessions,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_agent_sessions';
import type {
  ActivitySection,
  ActivityStep,
  AgentRun,
  AgentSession,
  AgentSessions,
  ModelUsage,
  ProcessStep,
  RunReach,
  RunStatus,
  SideEffects,
  ToolCallStep,
} from '../../../../../entity_analytics/components/ai_security/activity/types';
import type {
  AgentIdentity,
  AgentRow,
} from '../../../../../entity_analytics/components/ai_security/types';
import {
  getToolShellCommand,
  normaliseToolCommand,
} from '../../../../../entity_analytics/components/ai_security/utils';
import { buildActivityRows, getRootCommandLabel, type ActivityRow } from './activity_rows';
import { AskAiAboutRun } from './ask_ai_about_run';
import { formatSessionDuration, formatSessionStart, getLaunchLabel } from './session_labels';
import type { SessionCommands } from '../../../../../entity_analytics/components/ai_security/activity/session_commands';
import {
  findNewCommands,
  rankSessionAlerts,
  type SessionAlertSummary,
} from '../../../../../entity_analytics/components/ai_security/activity/notable_session';
import { SessionFacts } from '../../../../../entity_analytics/components/ai_security/components/session_facts';
import { parseHeadlessPrompt } from '../../../../../../common/entity_analytics/ai_security/activity/session_rules';
import { SessionsSummary } from './sessions_summary';
import { findPhraseRanges } from '../../../../../entity_analytics/components/ai_security/activity/rule_phrases';
import {
  useRulePromptPhrases,
  type RulePhrases,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_rule_phrases';
import {
  alertsByProcess,
  SessionAlerts,
  StepAlertsBadge,
  StepAlertsContext,
  useStepAlerts,
} from './session_alerts';
import { AI_AGENT_TEST_IDS } from '../test_ids';
import { ACCOUNT_SESSIONS_STATE, INFERRED_FROM_COMMAND } from '../translations';
import {
  LAUNCH_BADGE,
  LAUNCH_LINE,
} from '../../../../../entity_analytics/components/ai_security/translations';

const RECORDED_BY_DEFEND = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.recordedByDefend',
  { defaultMessage: 'Ran, recorded by Elastic Defend' }
);
const SESSION_VIEW_LINK = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.openProcessTree',
  { defaultMessage: 'Open in Session View' }
);
const UNNAMED_PROCESS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.unnamedProcess',
  { defaultMessage: 'Process with no name or command line recorded' }
);
const PROMPT_TEXT_NOT_LOGGED = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.promptNotLogged',
  { defaultMessage: 'Prompt submitted, text not logged' }
);
const OTEL_BY_ACCOUNT = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.otelByAccountTip',
  {
    defaultMessage:
      'Matched to this install by account and time. Steps from another install on the same account can show here.',
  }
);

/** Shortens a session ID for display; the full value is in the tooltip. */
const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

const MAX_LABEL_LENGTH = 300;

const getModelUsageLabel = ({ models, requests, inputTokens, outputTokens }: ModelUsage): string =>
  [
    models.join(', '),
    i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.activity.modelRequests', {
      defaultMessage: '{requests, plural, one {# request} other {# requests}}',
      values: { requests },
    }),
    i18n.translate('xpack.securitySolution.flyout.entityDetails.aiAgent.activity.modelTokens', {
      defaultMessage: '{tokens, plural, one {# token} other {# tokens}}',
      values: { tokens: inputTokens + outputTokens },
    }),
  ]
    .filter(Boolean)
    .join(' · ');

type OpenProcessTree = (step: ProcessStep) => void;

/**
 * A command line in monospace at body size. `intent` is what the agent asked to run (a tool call)
 * and sits on a shaded block; `process` is what Elastic Defend saw run, as plain text.
 */
const CommandLabel = ({
  label,
  fullText,
  variant = 'process',
}: {
  label?: string;
  fullText?: string;
  variant?: 'intent' | 'process';
}) => {
  const { euiTheme } = useEuiTheme();
  if (!label) {
    return (
      <EuiText size="xs" color="subdued">
        {UNNAMED_PROCESS}
      </EuiText>
    );
  }
  const code = (
    <code
      tabIndex={fullText ? 0 : undefined}
      css={css`
        display: block;
        font-family: ${euiTheme.font.familyCode};
        font-size: inherit;
        font-weight: ${euiTheme.font.weight.regular};
        line-height: 1.5;
        color: ${euiTheme.colors.textParagraph};
        word-break: break-all;
        ${variant === 'intent'
          ? `
        background: ${euiTheme.colors.backgroundBaseSubdued};
        padding: ${euiTheme.size.xs} ${euiTheme.size.s};
        border-radius: ${euiTheme.border.radius.small};
        `
          : ''}
      `}
    >
      {label.length > MAX_LABEL_LENGTH ? `${label.slice(0, MAX_LABEL_LENGTH)}…` : label}
    </code>
  );
  return (
    <EuiText size="xs">
      {fullText ? <EuiToolTip content={fullText}>{code}</EuiToolTip> : code}
    </EuiText>
  );
};

const StepBadges = ({
  isToolShell,
  ranAsOtherUser,
  sideEffects,
}: {
  isToolShell: boolean;
  ranAsOtherUser?: string;
  sideEffects?: SideEffects;
}) => {
  const hasSideEffects =
    !!sideEffects && (sideEffects.fileEvents > 0 || sideEffects.networkEvents > 0);
  if (!isToolShell && !ranAsOtherUser && !hasSideEffects) return null;
  return (
    <EuiFlexGroup gutterSize="xs" wrap responsive={false} alignItems="center">
      {isToolShell && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">
            <FormattedMessage
              id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.toolShell"
              defaultMessage="Tool shell"
            />
          </EuiBadge>
        </EuiFlexItem>
      )}
      {ranAsOtherUser && (
        <EuiFlexItem grow={false}>
          <EuiBadge color={ranAsOtherUser === 'root' ? 'danger' : 'warning'}>
            <FormattedMessage
              id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.ranAs"
              defaultMessage="Ran as {user}"
              values={{ user: ranAsOtherUser }}
            />
          </EuiBadge>
        </EuiFlexItem>
      )}
      {sideEffects && hasSideEffects && (
        <EuiFlexItem grow={false}>
          <EuiToolTip
            content={[
              ...sideEffects.files,
              ...sideEffects.domains,
              ...sideEffects.destinations,
            ].join('\n')}
          >
            <EuiText size="xs" color="subdued" tabIndex={0}>
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.sideEffects"
                defaultMessage="{files, plural, one {# file event} other {# file events}}, {connections, plural, one {# connection} other {# connections}}"
                values={{
                  files: sideEffects.fileEvents,
                  connections: sideEffects.networkEvents,
                }}
              />
            </EuiText>
          </EuiToolTip>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

const ProcessStepRow = memo(
  ({
    step,
    label: labelOverride,
    sameAsToolCall = false,
    onOpenProcessTree,
  }: {
    step: ProcessStep;
    /** Shown instead of the command line, which then moves to a tooltip. */
    label?: string;
    /** The tool call above already shows this command, so only what Defend saw is shown. */
    sameAsToolCall?: boolean;
    onOpenProcessTree: OpenProcessTree;
  }) => {
    const { process, sideEffects, ranAsOtherUser } = step;
    const stepAlerts = useStepAlerts(process.entityId);
    const toolCommand = getToolShellCommand(process.commandLine);
    const label = labelOverride ?? toolCommand ?? process.commandLine ?? process.name;
    const canOpenTree = !!process.documentId && !!process.index && !!process.entryLeaderEntityId;
    return (
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type="commandLine" size="s" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem
          css={css`
            min-width: 0;
          `}
        >
          {stepAlerts.length > 0 && (
            <div>
              <StepAlertsBadge alerts={stepAlerts} />
            </div>
          )}
          {sameAsToolCall ? (
            <EuiText size="xs" color="subdued">
              {RECORDED_BY_DEFEND}
            </EuiText>
          ) : (
            <CommandLabel
              label={label}
              fullText={label !== process.commandLine ? process.commandLine : undefined}
            />
          )}
          <StepBadges
            isToolShell={toolCommand !== undefined}
            ranAsOtherUser={ranAsOtherUser}
            sideEffects={sideEffects}
          />
        </EuiFlexItem>
        {canOpenTree && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={SESSION_VIEW_LINK} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="commandLine"
                size="xs"
                aria-label={SESSION_VIEW_LINK}
                onClick={() => onOpenProcessTree(step)}
                data-test-subj={AI_AGENT_TEST_IDS.sessionViewLink}
              />
            </EuiToolTip>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
);
ProcessStepRow.displayName = 'ProcessStepRow';

/** The process ran exactly the command the tool call shows, so repeating it adds nothing. */
const isSameCommand = ({ process }: ProcessStep, toolCommand: string | undefined): boolean => {
  if (!toolCommand) return false;
  const command = getToolShellCommand(process.commandLine) ?? process.commandLine;
  return normaliseToolCommand(command) === normaliseToolCommand(toolCommand);
};

const ToolCallContent = memo(
  ({
    step,
    nested,
    shell,
    onOpenProcessTree,
  }: {
    step: ToolCallStep;
    nested: readonly ProcessStep[];
    /** The hidden tool shell, whose alerts belong to this call. */
    shell?: ProcessStep;
    onOpenProcessTree: OpenProcessTree;
  }) => {
    const { euiTheme } = useEuiTheme();
    const shellAlerts = useStepAlerts(shell?.process.entityId);
    return (
      <>
        <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="wrench" size="s" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem
            css={css`
              min-width: 0;
            `}
          >
            <EuiText size="xs">
              <strong>
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.toolCall"
                  defaultMessage="Tool call: {tool}"
                  values={{ tool: step.toolName ?? '?' }}
                />
              </strong>{' '}
              {shellAlerts.length > 0 && <StepAlertsBadge alerts={shellAlerts} />}{' '}
              {step.mcpServer && (
                <EuiTextColor color="subdued">
                  <FormattedMessage
                    id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.mcpServer"
                    defaultMessage="(MCP server {server})"
                    values={{ server: step.mcpServer }}
                  />
                </EuiTextColor>
              )}
            </EuiText>
            {step.commandLine && (
              <div
                css={css`
                  margin-top: ${euiTheme.size.xs};
                `}
              >
                <CommandLabel label={step.commandLine} variant="intent" />
              </div>
            )}
            {step.toolCallId && (
              <EuiText
                size="xs"
                color="subdued"
                title={step.documentId}
                data-test-subj={AI_AGENT_TEST_IDS.toolCallId}
              >
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.toolCallId"
                  defaultMessage="Tool call ID {id}"
                  values={{ id: <EuiCode transparentBackground>{step.toolCallId}</EuiCode> }}
                />
              </EuiText>
            )}
          </EuiFlexItem>
          {step.decision === 'reject' && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="danger">
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.rejected"
                  defaultMessage="Rejected"
                />
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        {nested.length > 0 && (
          <EuiFlexGroup
            direction="column"
            gutterSize="xs"
            title={INFERRED_FROM_COMMAND}
            data-test-subj={AI_AGENT_TEST_IDS.toolCallProcesses}
            css={css`
              margin-top: ${euiTheme.size.xs};
              margin-left: ${euiTheme.size.s};
              padding-left: ${euiTheme.size.m};
              border-left: ${euiTheme.border.thin};
            `}
          >
            {nested.map((child) => (
              <EuiFlexItem key={child.process.entityId}>
                <ProcessStepRow
                  step={child}
                  sameAsToolCall={isSameCommand(child, step.commandLine)}
                  onOpenProcessTree={onOpenProcessTree}
                />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        )}
      </>
    );
  }
);
ToolCallContent.displayName = 'ToolCallContent';

const StepContent = ({
  step,
  onOpenProcessTree,
}: {
  step: ActivityStep;
  onOpenProcessTree: OpenProcessTree;
}) => {
  switch (step.kind) {
    case 'process':
      return <ProcessStepRow step={step} onOpenProcessTree={onOpenProcessTree} />;
    case 'prompt':
      return (
        <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="comment" size="s" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs">
              <strong>
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.prompt"
                  defaultMessage="Prompt"
                />
              </strong>{' '}
              {step.text ?? <em>{PROMPT_TEXT_NOT_LOGGED}</em>}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    case 'tool_call':
      return <ToolCallContent step={step} nested={[]} onOpenProcessTree={onOpenProcessTree} />;
    case 'otel_event':
      return (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="dot" size="s" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs">
              {step.eventName}
              {step.mcpServer ? ` (${step.mcpServer})` : ''}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      );
  }
};

const RowView = memo(
  ({ row, onOpenProcessTree }: { row: ActivityRow; onOpenProcessTree: OpenProcessTree }) => {
    const { euiTheme } = useEuiTheme();
    return (
      <EuiFlexGroup
        gutterSize="s"
        responsive={false}
        alignItems="flexStart"
        data-test-subj={`${AI_AGENT_TEST_IDS.step}-${row.step.kind}`}
        css={css`
          padding: ${euiTheme.size.s} 0;
          border-bottom: 1px solid ${euiTheme.colors.borderBaseSubdued};
        `}
      >
        <EuiFlexItem
          grow={false}
          css={css`
            min-width: 70px;
          `}
        >
          <EuiText
            size="xs"
            color="subdued"
            css={css`
              font-variant-numeric: tabular-nums;
            `}
          >
            <PreferenceFormattedDate value={new Date(row.step.timestamp)} dateFormat="HH:mm:ss" />
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem
          css={css`
            min-width: 0;
          `}
        >
          {row.kind === 'tool_call' ? (
            <ToolCallContent
              step={row.step}
              nested={row.children}
              shell={row.shell}
              onOpenProcessTree={onOpenProcessTree}
            />
          ) : (
            <StepContent step={row.step} onOpenProcessTree={onOpenProcessTree} />
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }
);
RowView.displayName = 'RowView';

const visibleSteps = (steps: readonly ActivityStep[], showSetup: boolean): ActivityStep[] =>
  showSetup ? [...steps] : steps.filter((step) => step.kind !== 'process' || !step.isSetup);

const Rows = ({
  steps,
  showSetup,
  headlessPrompt,
  onOpenProcessTree,
}: {
  steps: readonly ActivityStep[];
  showSetup: boolean;
  headlessPrompt?: string;
  onOpenProcessTree: OpenProcessTree;
}) => {
  const rows = useMemo(
    () => buildActivityRows(visibleSteps(steps, showSetup), headlessPrompt),
    [steps, showSetup, headlessPrompt]
  );
  return (
    <>
      {rows.map((row, index) => (
        <RowView
          key={`${row.step.kind}-${row.step.timestamp}-${index}`}
          row={row}
          onOpenProcessTree={onOpenProcessTree}
        />
      ))}
    </>
  );
};

const SectionView = memo(
  ({
    section,
    showSetup,
    headlessPrompt,
    isMatchedByAccount,
    onOpenProcessTree,
  }: {
    section: ActivitySection;
    showSetup: boolean;
    headlessPrompt?: string;
    isMatchedByAccount: boolean;
    onOpenProcessTree: OpenProcessTree;
  }) => (
    <>
      {section.sessionId && (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="baseline"
          responsive={false}
          wrap
          css={({ euiTheme }) => css`
            margin-top: ${euiTheme.size.m};
            padding-bottom: ${euiTheme.size.xs};
            border-bottom: ${euiTheme.border.thin};
          `}
        >
          <EuiFlexItem grow={false}>
            <EuiToolTip content={section.sessionId}>
              <EuiTitle size="xxxs">
                <h5 tabIndex={0}>
                  <FormattedMessage
                    id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.conversation"
                    defaultMessage="Conversation {id}"
                    values={{ id: shortId(section.sessionId) }}
                  />
                </h5>
              </EuiTitle>
            </EuiToolTip>
          </EuiFlexItem>
          {isMatchedByAccount && (
            <EuiFlexItem grow={false}>
              <EuiIconTip
                type="info"
                color="subdued"
                content={OTEL_BY_ACCOUNT}
                aria-label={OTEL_BY_ACCOUNT}
                iconProps={{ 'data-test-subj': AI_AGENT_TEST_IDS.otelByAccount }}
              />
            </EuiFlexItem>
          )}
          {section.modelUsage && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {getModelUsageLabel(section.modelUsage)}
              </EuiText>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      )}
      <Rows
        steps={section.steps}
        showSetup={showSetup}
        headlessPrompt={headlessPrompt}
        onOpenProcessTree={onOpenProcessTree}
      />
      <EuiSpacer size="s" />
    </>
  )
);
SectionView.displayName = 'SectionView';

const RunStatusBadge = ({ status }: { status?: RunStatus }) => {
  if (status?.kind === 'running') {
    return (
      <EuiBadge color="accent" data-test-subj={AI_AGENT_TEST_IDS.runStatus}>
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.runningNow"
          defaultMessage="Running now"
        />
      </EuiBadge>
    );
  }
  if (status?.kind === 'stale') {
    return (
      <EuiBadge color="hollow" data-test-subj={AI_AGENT_TEST_IDS.runStatus}>
        <FormattedMessage
          id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.noEndEventSince"
          defaultMessage="No end event since {time}"
          values={{ time: <PreferenceFormattedDate value={new Date(status.since)} /> }}
        />
      </EuiBadge>
    );
  }
  return null;
};

const getOutsideLabel = ({ filesOutside, destinations, workingDirectory }: RunReach) => {
  const files = filesOutside.length;
  const destinationCount = destinations.length;
  if (!workingDirectory) {
    return destinationCount > 0
      ? i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.destinations',
          {
            defaultMessage:
              '{destinations, plural, one {# network destination} other {# network destinations}}',
            values: { destinations: destinationCount },
          }
        )
      : undefined;
  }
  if (files > 0 && destinationCount > 0) {
    return i18n.translate(
      'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.filesAndDestinationsOutside',
      {
        defaultMessage:
          '{files, plural, one {# file} other {# files}} and {destinations, plural, one {# network destination} other {# network destinations}} outside {directory}',
        values: { files, destinations: destinationCount, directory: workingDirectory },
      }
    );
  }
  if (files > 0) {
    return i18n.translate(
      'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.filesOutside',
      {
        defaultMessage: '{files, plural, one {# file} other {# files}} outside {directory}',
        values: { files, directory: workingDirectory },
      }
    );
  }
  if (destinationCount > 0) {
    return i18n.translate(
      'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.destinationsOutside',
      {
        defaultMessage:
          '{destinations, plural, one {# network destination} other {# network destinations}} outside {directory}',
        values: { destinations: destinationCount, directory: workingDirectory },
      }
    );
  }
  return undefined;
};

const HEADLESS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.headless',
  { defaultMessage: 'headless' }
);
const PERMISSION_PROMPTS_OFF = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.reach.permissionPromptsOff',
  { defaultMessage: 'permission prompts off' }
);
const HEADLESS_BADGE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.headlessBadge',
  { defaultMessage: 'Headless' }
);
const PERMISSION_PROMPTS_OFF_BADGE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.permissionPromptsOffBadge',
  { defaultMessage: 'Permission prompts off' }
);

/**
 * One line under the run header: how it was launched, whether it was headless or ran with
 * permission prompts off, and what it touched outside its working directory. Parts with no data
 * are left out rather than shown as zero.
 */
const ReachLine = ({ run }: { run: AgentRun }) => {
  const { reach } = run;
  const outside = getOutsideLabel(reach);
  const parts: Array<{ key: string; node: React.ReactNode }> = [
    ...(run.launchMode !== 'unknown' || run.root.entryLeaderName
      ? [{ key: 'launch', node: getLaunchLabel(run) }]
      : []),
    ...(run.isHeadless ? [{ key: 'headless', node: HEADLESS }] : []),
    ...(reach.permissionPromptsOff
      ? [
          {
            key: 'permissions',
            node: <EuiTextColor color="danger">{PERMISSION_PROMPTS_OFF}</EuiTextColor>,
          },
        ]
      : []),
    ...(outside
      ? [
          {
            key: 'outside',
            node: (
              <EuiToolTip
                content={[...reach.filesOutside, ...reach.destinations].slice(0, 20).join('\n')}
              >
                <span tabIndex={0}>{outside}</span>
              </EuiToolTip>
            ),
          },
        ]
      : []),
  ];
  if (parts.length === 0) return null;
  return (
    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.reachLine}>
      {parts.map(({ key, node }, index) => (
        <React.Fragment key={key}>
          {index > 0 && ' · '}
          {node}
        </React.Fragment>
      ))}
    </EuiText>
  );
};

const NO_PROMPT_RULES: readonly RulePhrases[] = [];

/**
 * The prompt, with the phrases that alerting rules match marked, and which rules they were. Only
 * rules that alerted in this session count, so a mark always has an alert behind it.
 */
const HighlightedPrompt = ({ text, rules }: { text: string; rules: readonly RulePhrases[] }) => {
  const { euiTheme } = useEuiTheme();
  const { ranges, matchedRules } = useMemo(() => {
    const matched = rules.filter(({ phrases }) => findPhraseRanges(text, phrases).length > 0);
    return {
      ranges: findPhraseRanges(
        text,
        matched.flatMap(({ phrases }) => phrases)
      ),
      matchedRules: matched.map(({ ruleName }) => ruleName),
    };
  }, [text, rules]);

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(({ start, end }) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark
        key={start}
        data-test-subj={AI_AGENT_TEST_IDS.promptMatch}
        css={css`
          background: ${euiTheme.colors.backgroundLightDanger};
          color: ${euiTheme.colors.textDanger};
          font-weight: ${euiTheme.font.weight.semiBold};
          border-radius: ${euiTheme.border.radius.small};
          padding: 0 2px;
        `}
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));

  return (
    <>
      <EuiText size="s">
        <p>{parts}</p>
      </EuiText>
      {matchedRules.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.promptMatchRules}>
            <EuiIcon type="warning" color="danger" size="s" aria-hidden={true} />{' '}
            <FormattedMessage
              id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.promptMatchedBy"
              defaultMessage="Highlighted text matched {rules}"
              values={{ rules: <strong>{matchedRules.join(', ')}</strong> }}
            />
          </EuiText>
        </>
      )}
    </>
  );
};

/** What a session did: Ask AI, the reach line, the headless prompt and the steps. */
const RunBody = memo(
  ({
    run,
    identity,
    agentRow,
    showSetup,
    isMatchedByAccount,
    promptRules,
    onOpenProcessTree,
  }: {
    run: AgentRun;
    identity: AgentIdentity;
    agentRow?: AgentRow;
    showSetup: boolean;
    isMatchedByAccount: boolean;
    /** Phrase lists of the rules that alerted in the session, to highlight in the prompt. */
    promptRules: readonly RulePhrases[];
    onOpenProcessTree: OpenProcessTree;
  }) => {
    const rootStep: ProcessStep = {
      kind: 'process',
      timestamp: run.root.timestamp,
      process: run.root,
      isAgentProcess: true,
      isSetup: false,
    };
    const headlessPrompt = run.isHeadless ? run.headlessPrompt : undefined;
    return (
      <>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem
            css={css`
              min-width: 0;
            `}
          >
            <ReachLine run={run} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AskAiAboutRun identity={identity} agent={agentRow} run={run} />
          </EuiFlexItem>
        </EuiFlexGroup>
        {headlessPrompt && (
          <>
            <EuiSpacer size="xs" />
            <EuiSpacer size="s" />
            <EuiPanel
              color="subdued"
              paddingSize="m"
              hasShadow={false}
              data-test-subj={AI_AGENT_TEST_IDS.headlessPrompt}
            >
              <EuiTitle size="xxxs">
                <h5>
                  <FormattedMessage
                    id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.headlessPromptLabel"
                    defaultMessage="Prompt"
                  />
                </h5>
              </EuiTitle>
              <EuiSpacer size="xs" />
              <HighlightedPrompt text={headlessPrompt} rules={promptRules} />
            </EuiPanel>
          </>
        )}
        <EuiSpacer size="m" />
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.startedWith"
            defaultMessage="Started with"
          />
        </EuiText>
        <EuiSpacer size="xs" />
        <ProcessStepRow
          step={rootStep}
          label={
            run.isHeadless ? getRootCommandLabel(run.root.commandLine, headlessPrompt) : undefined
          }
          onOpenProcessTree={onOpenProcessTree}
        />
        <EuiSpacer size="s" />
        {run.sections.map((section, index) => (
          <SectionView
            key={section.sessionId ?? `no-session-${index}`}
            section={section}
            showSetup={showSetup}
            headlessPrompt={headlessPrompt}
            isMatchedByAccount={isMatchedByAccount}
            onOpenProcessTree={onOpenProcessTree}
          />
        ))}
      </>
    );
  }
);
RunBody.displayName = 'RunBody';

const isSetupStep = (step: ActivityStep): boolean => step.kind === 'process' && step.isSetup;

interface SessionProps {
  readonly agent: AgentRow | AgentIdentity;
  readonly sessions: AgentSessions;
  readonly session: AgentSession;
  readonly onOpenProcessTree: OpenProcessTree;
}

interface SessionRowProps extends SessionProps {
  readonly commands?: SessionCommands;
  /** Commands no earlier session of this agent ran. */
  readonly newCommands?: readonly string[];
  /** Opened from the overview: starts expanded and scrolls into view. */
  readonly isFocused?: boolean;
  /** Start expanded if the session has alerts or is running. False when one session was asked for. */
  readonly autoExpand?: boolean;
}

/** The second read: what one session did, loaded when its row is expanded. */
const SessionDetail = ({
  agent,
  sessions,
  session,
  onOpenProcessTree,
  alertsOpen,
  onAlertsOpenChange,
}: SessionProps & {
  alertsOpen: boolean;
  onAlertsOpenChange: (isOpen: boolean) => void;
}) => {
  const { data, isLoading, isError } = useAiAgentSessionDetail({ agent, sessions, session });
  const [showSetup, setShowSetup] = useState(false);
  const sessionAlerts = useMemo(
    () =>
      rankSessionAlerts(
        [...new Set([...session.alertIds, ...(data?.run?.alertIds ?? [])])],
        sessions.alerts
      ).alerts,
    [session.alertIds, data?.run?.alertIds, sessions.alerts]
  );
  const stepAlerts = useMemo(() => alertsByProcess(sessionAlerts), [sessionAlerts]);
  const { data: promptRules } = useRulePromptPhrases(
    sessionAlerts.map(({ ruleUuid }) => ruleUuid).filter((id): id is string => !!id)
  );
  const setupCount = useMemo(
    () =>
      data
        ? [
            ...(data.run?.sections.flatMap((section) => section.steps) ?? []),
            ...data.unplacedSteps,
          ].filter(isSetupStep).length
        : 0,
    [data]
  );

  if (isLoading) return <EuiSkeletonText lines={3} size="s" />;
  if (isError || !data) {
    return (
      <KbnDangerCallout
        announceOnMount
        size="s"
        title={i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.detailError',
          { defaultMessage: 'What this session did could not be loaded' }
        )}
      />
    );
  }

  const agentRow = 'watchlistIds' in agent ? agent : undefined;
  return (
    <StepAlertsContext.Provider value={stepAlerts}>
      <div data-test-subj={AI_AGENT_TEST_IDS.sessionDetail}>
        {sessionAlerts.length > 0 && (
          <>
            <SessionAlerts
              alerts={sessionAlerts}
              isOpen={alertsOpen}
              onToggle={onAlertsOpenChange}
            />
            <EuiSpacer size="m" />
          </>
        )}
        {data.truncated && (
          <EuiText size="xs" color="warning">
            <FormattedMessage
              id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.detailTruncated"
              defaultMessage="Only the newest steps are shown. This session has more activity than one read returns."
            />
          </EuiText>
        )}
        {data.run && (
          <RunBody
            run={data.run}
            identity={agent}
            agentRow={agentRow}
            showSetup={showSetup}
            isMatchedByAccount={data.otelMatch === 'account'}
            promptRules={promptRules ?? NO_PROMPT_RULES}
            onOpenProcessTree={onOpenProcessTree}
          />
        )}
        {data.unplacedSteps.length > 0 && (
          <EuiPanel
            color="subdued"
            hasShadow={false}
            paddingSize="s"
            data-test-subj={AI_AGENT_TEST_IDS.unplacedSteps}
          >
            <EuiTitle size="xxs">
              <h4>
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.unplacedTitle"
                  defaultMessage="Steps not tied to a session"
                />
              </h4>
            </EuiTitle>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.unplacedBody"
                defaultMessage="Descendants of this install in this session's time range whose parent process was not recorded."
              />
            </EuiText>
            <Rows
              steps={data.unplacedSteps}
              showSetup={showSetup}
              onOpenProcessTree={onOpenProcessTree}
            />
          </EuiPanel>
        )}
        {setupCount > 0 && (
          <>
            <EuiSpacer size="s" />
            <EuiSwitch
              compressed
              label={i18n.translate(
                'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.showSetup',
                {
                  defaultMessage: 'Show setup commands ({count})',
                  values: { count: setupCount },
                }
              )}
              checked={showSetup}
              onChange={(event) => setShowSetup(event.target.checked)}
              data-test-subj={AI_AGENT_TEST_IDS.setupToggle}
            />
          </>
        )}
      </div>
    </StepAlertsContext.Provider>
  );
};

const SessionLength = ({ session }: { session: AgentSession }) => {
  if (session.status?.kind === 'running' || session.status?.kind === 'stale') {
    return <RunStatusBadge status={session.status} />;
  }
  if (!session.end) return null;
  return (
    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.sessionDuration}>
      {formatSessionDuration(new Date(session.end).getTime() - new Date(session.start).getTime())}
    </EuiText>
  );
};

const MAX_COMMAND_NAMES = 5;

const clampTwoLines = css`
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
`;

/** What the session was asked (a headless prompt) or, when there's none, where it ran. */
const SessionSubject = ({ session }: { session: AgentSession }) => {
  const prompt = useMemo(
    () => parseHeadlessPrompt(undefined, session.root.commandLine).prompt,
    [session.root.commandLine]
  );
  if (prompt) {
    return (
      <EuiText size="xs" data-test-subj={AI_AGENT_TEST_IDS.sessionSubject}>
        <div css={clampTwoLines}>
          <EuiTextColor color="subdued">{'\u201C'}</EuiTextColor>
          {prompt}
          <EuiTextColor color="subdued">{'\u201D'}</EuiTextColor>
        </div>
      </EuiText>
    );
  }
  if (!session.root.workingDirectory) return null;
  return (
    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.sessionSubject}>
      <div css={clampTwoLines}>
        <EuiIcon type="folderOpen" size="s" aria-hidden={true} /> {session.root.workingDirectory}
      </div>
    </EuiText>
  );
};

const EXPAND_SESSION = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.expandSession',
  { defaultMessage: 'Show what this session did' }
);
const COLLAPSE_SESSION = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.collapseSession',
  { defaultMessage: 'Hide what this session did' }
);
const SHOW_SESSION_ALERTS = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.showSessionAlerts',
  { defaultMessage: "Show this session's alerts" }
);

const NEW_COMMAND_TOOLTIP = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.newCommandTooltip',
  { defaultMessage: 'New for this agent: no earlier session in the last 30 days ran it' }
);

/** The commands the session ran, by name, once the commands read is back. New ones first. */
const NO_MACHINE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.noMachine',
  { defaultMessage: 'No machine: only the vendor\u2019s telemetry saw this session' }
);

/** Where the session ran, so sessions on different machines are told apart in one list. */
const SessionMachine = ({ session }: { session: AgentSession }) => {
  const facts = session.summary;
  if (!facts) return null;
  const machine = facts.hostName ?? facts.hostId;
  return (
    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.sessionMachine}>
      <EuiIcon type="compute" size="s" aria-hidden={true} />{' '}
      {machine ? (facts.userName ? `${machine} \u00b7 ${facts.userName}` : machine) : NO_MACHINE}
    </EuiText>
  );
};

const SessionCommandsLine = ({
  commands,
  newCommands = [],
}: {
  commands?: SessionCommands;
  newCommands?: readonly string[];
}) => {
  if (!commands || commands.count === 0) return null;
  const isNew = new Set(newCommands);
  // New commands first, so the ones worth reading are never cut off.
  const ordered = [
    ...commands.names.filter((name) => isNew.has(name)),
    ...commands.names.filter((name) => !isNew.has(name)),
  ];
  const shown = ordered.slice(0, MAX_COMMAND_NAMES);
  const more = ordered.length - shown.length;
  return (
    <EuiText size="xs" color="subdued" data-test-subj={AI_AGENT_TEST_IDS.sessionCommands}>
      <FormattedMessage
        id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.sessionCommands"
        defaultMessage="{count, plural, one {# command} other {# commands}}:"
        values={{ count: commands.count }}
      />{' '}
      {shown.map((name, index) => (
        <React.Fragment key={name}>
          {index > 0 && ' '}
          {isNew.has(name) ? (
            <EuiToolTip content={NEW_COMMAND_TOOLTIP}>
              <EuiBadge
                color="warning"
                tabIndex={0}
                aria-label={`${name}, ${NEW_COMMAND_TOOLTIP}`}
                data-test-subj={AI_AGENT_TEST_IDS.sessionNewCommand}
              >
                {name}
              </EuiBadge>
            </EuiToolTip>
          ) : (
            <EuiCode transparentBackground>{name}</EuiCode>
          )}
        </React.Fragment>
      ))}
      {more > 0 && (
        <>
          {' '}
          <FormattedMessage
            id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.sessionMoreCommands"
            defaultMessage="+{more} more"
            values={{ more }}
          />
        </>
      )}
    </EuiText>
  );
};

/** The session's riskiest alert rule, so the row says why it alerted without opening it. */
const SessionAlertRules = ({ summary }: { summary: SessionAlertSummary }) => {
  const [top, ...others] = summary.ruleNames;
  if (!top) return null;
  const severity = summary.alerts[0]?.severity?.toLowerCase();
  return (
    <EuiText size="xs" data-test-subj={AI_AGENT_TEST_IDS.sessionTopRule}>
      <EuiIcon type="warning" color="danger" size="s" aria-hidden={true} />{' '}
      <FormattedMessage
        id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.topRule"
        defaultMessage="Highest risk: {rule}"
        values={{ rule: <strong>{top}</strong> }}
      />
      {severity && <EuiTextColor color="subdued">{` · ${severity}`}</EuiTextColor>}
      {others.length > 0 && (
        <>
          <EuiTextColor color="subdued">{' · '}</EuiTextColor>
          <EuiToolTip content={others.join('\n')}>
            <EuiTextColor color="subdued" tabIndex={0}>
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.otherRules"
                defaultMessage="{count, plural, one {# more rule} other {# more rules}}"
                values={{ count: others.length }}
              />
            </EuiTextColor>
          </EuiToolTip>
        </>
      )}
    </EuiText>
  );
};

/**
 * The collapsed row. First line: when, how long, how it was launched, and the flags worth
 * stopping for. Then what it was asked or where it ran, and the commands it ran.
 */
const SessionRowHeader = ({
  session,
  now,
  commands,
  newCommands,
  alertSummary,
  onToggle,
  onShowAlerts,
}: {
  session: AgentSession;
  now: number;
  commands?: SessionCommands;
  newCommands?: readonly string[];
  alertSummary?: SessionAlertSummary;
  onToggle: () => void;
  onShowAlerts: () => void;
}) => {
  const hasPrompt = !!parseHeadlessPrompt(undefined, session.root.commandLine).prompt;
  return (
    <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
      <EuiFlexItem>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiText size="s" data-test-subj={AI_AGENT_TEST_IDS.sessionStart}>
              <EuiToolTip content={<PreferenceFormattedDate value={new Date(session.start)} />}>
                <EuiLink
                  color="text"
                  onClick={onToggle}
                  data-test-subj={AI_AGENT_TEST_IDS.sessionTitle}
                >
                  <strong>{formatSessionStart(session.start, now)}</strong>
                </EuiLink>
              </EuiToolTip>
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <SessionLength session={session} />
          </EuiFlexItem>
          {session.summary && !session.summary.vendorSessionId && (
            <EuiFlexItem grow={false}>
              <EuiToolTip content={LAUNCH_LINE}>
                <EuiBadge color="hollow" tabIndex={0} data-test-subj="aiAgentActivityLaunchBadge">
                  {LAUNCH_BADGE}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          )}
          {session.launchMode !== 'unknown' && (
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {getLaunchLabel(session)}
              </EuiText>
            </EuiFlexItem>
          )}
          {((session.isHeadless && !hasPrompt) || session.permissionPromptsOff) && (
            <EuiFlexItem grow={false} data-test-subj={AI_AGENT_TEST_IDS.sessionFlags}>
              <EuiFlexGroup gutterSize="xs" responsive={false}>
                {session.isHeadless && !hasPrompt && (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="hollow">{HEADLESS_BADGE}</EuiBadge>
                  </EuiFlexItem>
                )}
                {session.permissionPromptsOff && (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="warning">{PERMISSION_PROMPTS_OFF_BADGE}</EuiBadge>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlexItem>
          )}
          {session.alertIds.length > 0 && (
            <EuiFlexItem grow={false}>
              <EuiBadge
                color="danger"
                onClick={onShowAlerts}
                onClickAriaLabel={SHOW_SESSION_ALERTS}
                data-test-subj={AI_AGENT_TEST_IDS.sessionAlerts}
              >
                <FormattedMessage
                  id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.sessionAlerts"
                  defaultMessage="{count, plural, one {# alert} other {# alerts}}"
                  values={{ count: session.alertIds.length }}
                />
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
      {alertSummary && (
        <EuiFlexItem>
          <SessionAlertRules summary={alertSummary} />
        </EuiFlexItem>
      )}
      <EuiFlexItem>
        <SessionSubject session={session} />
      </EuiFlexItem>
      {session.summary && (
        <EuiFlexItem>
          <SessionFacts facts={session.summary} />
        </EuiFlexItem>
      )}
      <EuiFlexItem>
        <SessionMachine session={session} />
      </EuiFlexItem>
      <EuiFlexItem>
        <SessionCommandsLine commands={commands} newCommands={newCommands} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * Sessions with alerts and sessions still running start expanded, unless one session was asked
 * for. Then only that one opens, so the rows above it stay short and it scrolls into view.
 */
const SessionRow = memo(
  ({
    agent,
    sessions,
    session,
    commands,
    newCommands,
    isFocused = false,
    autoExpand = true,
    onOpenProcessTree,
  }: SessionRowProps) => {
    const [isOpen, setIsOpen] = useState(
      () =>
        isFocused ||
        (autoExpand && (session.alertIds.length > 0 || session.status?.kind === 'running'))
    );
    const accordionId = useGeneratedHtmlId({ prefix: 'aiAgentSession' });
    const alertSummary = useMemo(
      () =>
        session.alertIds.length > 0
          ? rankSessionAlerts(session.alertIds, sessions.alerts)
          : undefined,
      [session.alertIds, sessions.alerts]
    );
    const [alertsOpen, setAlertsOpen] = useState(false);
    const toggle = useCallback(() => setIsOpen((open) => !open), []);
    const showAlerts = useCallback(() => {
      setIsOpen(true);
      setAlertsOpen(true);
    }, []);
    const panelRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!isFocused) return;
      setIsOpen(true);
      requestAnimationFrame(() =>
        panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      );
    }, [isFocused]);
    return (
      <EuiPanel
        hasBorder
        paddingSize="s"
        panelRef={panelRef}
        data-test-subj={AI_AGENT_TEST_IDS.session}
      >
        <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={isOpen ? COLLAPSE_SESSION : EXPAND_SESSION}
              disableScreenReaderOutput
            >
              <EuiButtonIcon
                iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
                color="text"
                aria-label={isOpen ? COLLAPSE_SESSION : EXPAND_SESSION}
                aria-expanded={isOpen}
                aria-controls={accordionId}
                onClick={toggle}
                data-test-subj={AI_AGENT_TEST_IDS.sessionToggle}
              />
            </EuiToolTip>
          </EuiFlexItem>
          <EuiFlexItem
            css={css`
              min-width: 0;
            `}
          >
            <SessionRowHeader
              session={session}
              now={sessions.now}
              commands={commands}
              newCommands={newCommands}
              alertSummary={alertSummary}
              onToggle={toggle}
              onShowAlerts={showAlerts}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        {isOpen && (
          <div id={accordionId}>
            <EuiSpacer size="m" />
            <SessionDetail
              agent={agent}
              sessions={sessions}
              session={session}
              onOpenProcessTree={onOpenProcessTree}
              alertsOpen={alertsOpen}
              onAlertsOpenChange={setAlertsOpen}
            />
          </div>
        )}
      </EuiPanel>
    );
  }
);
SessionRow.displayName = 'SessionRow';

/** Opens Session View for a process step's terminal session. */
const useOpenProcessTree = () => {
  const { openSessionView } = useFlyoutApi();
  return useCallback(
    ({ process }: ProcessStep) => {
      if (!process.documentId || !process.index) return;
      const hit = buildDataTableRecord({
        _id: process.documentId,
        _index: process.index,
        fields: {
          '@timestamp': [process.timestamp],
          'process.entity_id': [process.entityId],
          ...(process.entryLeaderEntityId
            ? { 'process.entry_leader.entity_id': [process.entryLeaderEntityId] }
            : {}),
          ...(process.entryLeaderStart
            ? { 'process.entry_leader.start': [process.entryLeaderStart] }
            : {}),
          ...(process.name ? { 'process.name': [process.name] } : {}),
          'event.kind': ['event'],
        },
      });
      openSessionView({
        hit,
        jumpToEntityId: process.entityId,
        jumpToCursor: process.timestamp,
        origin: FLYOUT_ORIGIN.SESSION_VIEW_PROCESS,
      });
    },
    [openSessionView]
  );
};

export const SESSIONS_PAGE_SIZE = 20;

export interface AgentActivityProps {
  readonly agent: AgentRow | AgentIdentity;
  /** A session to expand and scroll to, such as the one the overview's card opens. */
  readonly focusSessionId?: string;
}

/**
 * Agent activity: the agent's sessions in the last 30 days. A summary and a sessions-per-day
 * histogram sit above one collapsed row per session, newest first. Expanding a row reads what that
 * session did. Process steps open Session View for their terminal session.
 */
export const AgentActivity = memo(({ agent, focusSessionId }: AgentActivityProps) => {
  const { data, state, isLoading } = useAiAgentSessions(agent);
  const { data: commands } = useAiAgentSessionCommands(agent, data);
  const newCommands = useMemo(
    () => (data && commands ? findNewCommands(data, commands) : undefined),
    [data, commands]
  );
  const onOpenProcessTree = useOpenProcessTree();
  const [visibleCount, setVisibleCount] = useState(SESSIONS_PAGE_SIZE);
  const focusIndex = data?.sessions.findIndex(({ id }) => id === focusSessionId) ?? -1;
  useEffect(() => {
    // Page far enough to show the focused session.
    if (focusIndex >= 0) setVisibleCount((count) => Math.max(count, focusIndex + 1));
  }, [focusIndex]);

  if (isLoading) return <EuiSkeletonText lines={6} />;
  if (state === 'error') {
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate(
          'xpack.securitySolution.flyout.entityDetails.aiAgent.activity.error',
          { defaultMessage: 'Agent activity could not be loaded' }
        )}
      >
        {ACCOUNT_SESSIONS_STATE.error}
      </KbnDangerCallout>
    );
  }
  if (!data) {
    return (
      <EuiText size="s" data-test-subj={AI_AGENT_TEST_IDS.sessionsState}>
        {ACCOUNT_SESSIONS_STATE[state === 'ready' ? 'missing' : state]}
      </EuiText>
    );
  }

  const { sessions } = data;
  const shown = sessions.slice(0, visibleCount);

  return (
    <div data-test-subj={AI_AGENT_TEST_IDS.activity}>
      <SessionsSummary data={data} />
      <EuiSpacer size="m" />
      {data.truncated && (
        <>
          <EuiText size="xs" color="warning" data-test-subj={AI_AGENT_TEST_IDS.sessionsTruncated}>
            <FormattedMessage
              id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.truncated"
              defaultMessage="Only the newest sessions are shown. This agent has more activity in 30 days than one read returns."
            />
          </EuiText>
          <EuiSpacer size="s" />
        </>
      )}
      {shown.map((session) => (
        <React.Fragment key={session.id}>
          <SessionRow
            agent={agent}
            sessions={data}
            session={session}
            commands={commands?.get(session.id)}
            newCommands={newCommands?.get(session.id)}
            isFocused={session.id === focusSessionId}
            autoExpand={!focusSessionId}
            onOpenProcessTree={onOpenProcessTree}
          />
          <EuiSpacer size="s" />
        </React.Fragment>
      ))}
      {sessions.length > shown.length && (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              flush="left"
              onClick={() => setVisibleCount((count) => count + SESSIONS_PAGE_SIZE)}
              data-test-subj={AI_AGENT_TEST_IDS.sessionsShowMore}
            >
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.showMore"
                defaultMessage="Show more"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <FormattedMessage
                id="xpack.securitySolution.flyout.entityDetails.aiAgent.activity.showingCount"
                defaultMessage="Showing {shown} of {total}"
                values={{ shown: shown.length, total: sessions.length }}
              />
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
    </div>
  );
});
AgentActivity.displayName = 'AgentActivity';

/**
 * One session on its own: its header from the summary and its timeline from the source events. Used
 * for a session no agent owns, such as one the vendor sent with no account, and by anything that
 * opens a session without its agent.
 */
export const SingleSession = memo(
  ({
    agent,
    sessions,
  }: {
    readonly agent: AgentRow | AgentIdentity;
    readonly sessions: AgentSessions;
  }) => {
    const { data: commands } = useAiAgentSessionCommands(agent, sessions);
    const newCommands = useMemo(
      () => (commands ? findNewCommands(sessions, commands) : undefined),
      [sessions, commands]
    );
    const onOpenProcessTree = useOpenProcessTree();
    const [session] = sessions.sessions;
    if (!session) return null;
    return (
      <div data-test-subj={AI_AGENT_TEST_IDS.activity}>
        <SessionRow
          agent={agent}
          sessions={sessions}
          session={session}
          commands={commands?.get(session.id)}
          newCommands={newCommands?.get(session.id)}
          isFocused
          onOpenProcessTree={onOpenProcessTree}
        />
      </div>
    );
  }
);
SingleSession.displayName = 'SingleSession';
