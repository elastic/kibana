/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiBadge,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnDangerCallout, KbnInfoCallout } from '@kbn/ui-callout';
import { WORKFLOWS_APP_ID } from '@kbn/deeplinks-workflows';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { ExecutionStatus } from '@kbn/workflows';
import { useWorkflowsCapabilities } from '@kbn/workflows-ui';
import React, { useState } from 'react';
import type { RunSettingsResponse } from '../../../../../common/http_api/run_settings';
import { parseIntervalMinutes } from '../../../../../common/validation';
import { useKiTypeCounts } from '../../../hooks/use_ki_type_counts';
import { useKibana } from '../../../hooks/use_kibana';
import { useLatestWorkflowExecution } from '../../../hooks/use_latest_workflow_execution';
import { getWorkflowExecutionPath } from '../../../utils/get_workflow_execution_path';
import { getWorstExecution } from './dreaming_workflow_execution_utils';
import { managedAutomationLabels } from './run_settings_labels';

type HeaderState = 'notSetUp' | 'running' | 'failing' | 'paused' | 'partlyPaused' | 'active';

const FAILED: ReadonlySet<string> = new Set([ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT]);

const MAX_FAILURE_SUMMARY_LENGTH = 200;

/** The first line of an error, cut to a readable length. */
const summaryOf = (message: string): string => {
  const [firstLine = ''] = message.trim().split('\n');
  return firstLine.length > MAX_FAILURE_SUMMARY_LENGTH
    ? `${firstLine.slice(0, MAX_FAILURE_SUMMARY_LENGTH).trimEnd()}…`
    : firstLine;
};

/** The summary of a failure, with the control that shows the rest of it below the callout. */
const FailureSummary = ({
  message,
  isOpen,
  detailId,
  onToggle,
}: {
  message: string;
  isOpen: boolean;
  detailId: string;
  onToggle: () => void;
}) => {
  const summary = summaryOf(message);
  const hasMore = summary !== message.trim();
  return (
    <>
      <p data-test-subj="contextAiIndexDreamingFailedSummary">{summary}</p>
      {hasMore && (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          iconType={isOpen ? 'chevronSingleDown' : 'chevronSingleRight'}
          aria-expanded={isOpen}
          aria-controls={detailId}
          onClick={onToggle}
          data-test-subj="contextAiIndexDreamingFailedDetailToggle"
        >
          {isOpen
            ? i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.failedDetailHide', {
                defaultMessage: 'Hide the full error',
              })
            : i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.failedDetailToggle', {
                defaultMessage: 'Show the full error',
              })}
        </EuiButtonEmpty>
      )}
    </>
  );
};

const learnedTypes = ['fact.*', 'entity.*', 'memory.relationship'];

const Stat = ({
  label,
  children,
  testSubj,
}: {
  label: string;
  children: React.ReactNode;
  testSubj: string;
}) => (
  <EuiFlexItem grow={false} data-test-subj={testSubj}>
    <EuiText size="xs" color="subdued">
      <p>{label}</p>
    </EuiText>
    <EuiText size="s">
      <p>
        <strong>{children}</strong>
      </p>
    </EuiText>
  </EuiFlexItem>
);

const Learned = ({ aiIndexId }: { aiIndexId: string }) => {
  const { data } = useKiTypeCounts({ aiIndexId, types: learnedTypes });
  if (!data?.types) {
    return <>{'-'}</>;
  }
  const sum = (match: (type: string) => boolean) =>
    data.types.filter(({ type }) => match(type)).reduce((total, { count }) => total + count, 0);
  return (
    <>
      {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.learnedValue', {
        defaultMessage: '{facts} facts, {entities} entities, {links} links',
        values: {
          facts: sum((type) => type.startsWith('fact.')),
          entities: sum((type) => type.startsWith('entity.')),
          links: sum((type) => type === 'memory.relationship'),
        },
      })}
    </>
  );
};

interface DreamingStatusHeaderProps {
  aiIndexId: string;
  runSettings: RunSettingsResponse | undefined;
  isSetUp: boolean;
  workflowIds: readonly string[];
}

/**
 * What state dreaming is in and what it did lately: a status badge, the last and next run, what
 * it learned, and a callout when it is paused or failing. Whether it runs is the budget's to say.
 */
export const DreamingStatusHeader = ({
  aiIndexId,
  runSettings,
  isSetUp,
  workflowIds,
}: DreamingStatusHeaderProps) => {
  const {
    services: { application },
  } = useKibana();
  const [isFailureOpen, setIsFailureOpen] = useState(false);
  const failureDetailId = useGeneratedHtmlId({ prefix: 'contextAiIndexDreamingFailedDetail' });
  const { canReadWorkflow, canReadWorkflowExecution, canReadManagedWorkflowExecution } =
    useWorkflowsCapabilities();
  const canReadRuns =
    canReadWorkflow && canReadWorkflowExecution && canReadManagedWorkflowExecution;
  const latest = useLatestWorkflowExecution(workflowIds, {
    enabled: isSetUp && workflowIds.length > 0 && canReadRuns,
  });

  const executions = latest.executions ?? [];
  const failing = getWorstExecution(executions);
  const failedRun = failing && FAILED.has(failing.execution.status) ? failing : undefined;
  const serverStatus = runSettings?.dreaming_status;
  const state: HeaderState = !isSetUp
    ? 'notSetUp'
    : latest.isRunning
      ? 'running'
      : serverStatus === 'paused'
        ? 'paused'
        : failedRun
          ? 'failing'
          : serverStatus === 'partly_paused'
            ? 'partlyPaused'
            : 'active';

  const runHref = (workflowId: string, executionId: string) =>
    application.getUrlForApp(WORKFLOWS_APP_ID, {
      path: getWorkflowExecutionPath(workflowId, executionId),
    });
  // The run in progress belongs to whichever automation it is: dreaming, transcript dreaming or
  // relationships.
  const runningHref =
    latest.activeExecutionId && latest.activeWorkflowId
      ? runHref(latest.activeWorkflowId, latest.activeExecutionId)
      : undefined;
  const isHistoryUnavailable = executions.length === 0 && latest.unavailableWorkflowIds.length > 0;

  const lastStarted = executions
    .map(({ execution }) => execution.startedAt)
    .filter((startedAt) => startedAt !== undefined && startedAt !== '')
    .sort()
    .at(-1);
  // Each automation runs on its own schedule, so the next run is estimated for each one from its
  // own last start, and the earliest of them is shown.
  const nextRun = (runSettings?.workflows ?? [])
    .flatMap((row) => {
      const intervalMinutes =
        row.enabled && row.valid && row.interval ? parseIntervalMinutes(row.interval) : undefined;
      const started = executions
        .filter(({ workflowId }) => workflowId === row.workflow_id)
        .map(({ execution }) => execution.startedAt)
        .filter((startedAt) => startedAt !== undefined && startedAt !== '')
        .sort()
        .at(-1);
      return intervalMinutes && started
        ? [new Date(new Date(started).getTime() + intervalMinutes * 60_000)]
        : [];
    })
    .sort((a, b) => a.getTime() - b.getTime())
    .at(0);

  const badge = {
    notSetUp: (
      <EuiBadge color="hollow">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.notSetUp', {
          defaultMessage: 'Not set up',
        })}
      </EuiBadge>
    ),
    running: (
      <EuiBadge color="primary" iconType="play">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.running', {
          defaultMessage: 'Running',
        })}
      </EuiBadge>
    ),
    failing: (
      <EuiBadge color="danger" iconType="warning">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.failing', {
          defaultMessage: 'Failing',
        })}
      </EuiBadge>
    ),
    paused: (
      <EuiBadge color="default" iconType="pause">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.paused', {
          defaultMessage: 'Paused',
        })}
      </EuiBadge>
    ),
    partlyPaused: (
      <EuiBadge color="warning" iconType="pause">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.partlyPaused', {
          defaultMessage: 'Partly paused',
        })}
      </EuiBadge>
    ),
    active: (
      <EuiBadge color="success" iconType="check">
        {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.active', {
          defaultMessage: 'Active',
        })}
      </EuiBadge>
    ),
  }[state];

  return (
    <div data-test-subj="contextAiIndexDreamingHeader" data-state={state}>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2>
              {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.title', {
                defaultMessage: 'Dreaming',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false} data-test-subj="contextAiIndexDreamingStatusBadge">
          {badge}
        </EuiFlexItem>
        {/* A failing or running dreaming that is also partly paused shows both. */}
        {state !== 'partlyPaused' && serverStatus === 'partly_paused' && state !== 'notSetUp' && (
          <EuiFlexItem grow={false} data-test-subj="contextAiIndexDreamingPartlyPausedBadge">
            <EuiBadge color="warning" iconType="pause">
              {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.status.partlyPaused', {
                defaultMessage: 'Partly paused',
              })}
            </EuiBadge>
          </EuiFlexItem>
        )}
        {state === 'running' && runningHref && (
          <EuiFlexItem grow={false}>
            <EuiLink href={runningHref} data-test-subj="contextAiIndexDreamingViewRun">
              {i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.viewRun', {
                defaultMessage: 'View run',
              })}
            </EuiLink>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          {isSetUp
            ? i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.subtitle', {
                defaultMessage:
                  'Learns facts, entities and relationships from agent memories and transcripts.',
              })
            : i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.subtitleNotSetUp', {
                defaultMessage:
                  'Pick a starting point to set up dreaming. Nothing runs until you save.',
              })}
        </p>
      </EuiText>
      {isSetUp && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="xl" responsive={false} wrap>
            <Stat
              testSubj="contextAiIndexDreamingLastRun"
              label={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.lastRun', {
                defaultMessage: 'Last run',
              })}
            >
              {lastStarted ? (
                <FormattedRelative value={new Date(lastStarted)} />
              ) : isHistoryUnavailable ? (
                i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.unavailable', {
                  defaultMessage: 'Status unavailable',
                })
              ) : (
                i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.neverRun', {
                  defaultMessage: 'Never run',
                })
              )}
            </Stat>
            <Stat
              testSubj="contextAiIndexDreamingNextRun"
              label={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.nextRun', {
                defaultMessage: 'Next run',
              })}
            >
              {state === 'paused' ? (
                i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.nextPaused', {
                  defaultMessage: 'Paused',
                })
              ) : nextRun ? (
                <FormattedRelative value={nextRun} />
              ) : (
                i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.nextSoon', {
                  defaultMessage: 'Not scheduled yet',
                })
              )}
            </Stat>
            <Stat
              testSubj="contextAiIndexDreamingLearned"
              label={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.stat.learned', {
                defaultMessage: 'Learned',
              })}
            >
              <Learned aiIndexId={aiIndexId} />
            </Stat>
          </EuiFlexGroup>
        </>
      )}
      {state === 'failing' && failedRun && (
        <>
          <EuiSpacer size="m" />
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.failedTitle', {
              defaultMessage: 'The last {name} run failed',
              values: {
                name: failedRunName(runSettings, failedRun.workflowId),
              },
            })}
            data-test-subj="contextAiIndexDreamingFailedCallout"
            {...(failedRun.execution.error?.message && {
              text: (
                <FailureSummary
                  message={failedRun.execution.error.message}
                  isOpen={isFailureOpen}
                  detailId={failureDetailId}
                  onToggle={() => setIsFailureOpen((open) => !open)}
                />
              ),
            })}
            actionProps={{
              primary: {
                children: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.viewRun', {
                  defaultMessage: 'View run',
                }),
                href: runHref(failedRun.workflowId, failedRun.execution.id),
                'data-test-subj': 'contextAiIndexDreamingFailedViewRun',
              },
            }}
          />
          <div id={failureDetailId}>
            {isFailureOpen && failedRun.execution.error?.message && (
              <>
                <EuiSpacer size="s" />
                <EuiCodeBlock
                  language="text"
                  fontSize="s"
                  paddingSize="s"
                  whiteSpace="pre-wrap"
                  overflowHeight={200}
                  isCopyable
                  data-test-subj="contextAiIndexDreamingFailedDetail"
                >
                  {failedRun.execution.error.message}
                </EuiCodeBlock>
              </>
            )}
          </div>
        </>
      )}
      {state === 'paused' && (
        <>
          <EuiSpacer size="m" />
          <KbnInfoCallout
            announceOnMount
            size="s"
            title={
              runSettings?.pause.paused
                ? i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.pausedTitle', {
                    defaultMessage:
                      'Paused because Run automations is off in Effort and cost. Changes apply when you resume.',
                  })
                : i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.offTitle', {
                    defaultMessage:
                      'Dreaming is off. Turn it on in Effort and cost, under Custom. Changes apply when it is on.',
                  })
            }
            data-test-subj="contextAiIndexDreamingPausedCallout"
          />
        </>
      )}
    </div>
  );
};

const failedRunName = (
  runSettings: RunSettingsResponse | undefined,
  workflowId: string
): string => {
  const kind = runSettings?.workflows.find(({ workflow_id: id }) => id === workflowId)?.kind;
  return kind
    ? managedAutomationLabels[kind].toLowerCase()
    : i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.failedFallbackName', {
        defaultMessage: 'dreaming',
      });
};
