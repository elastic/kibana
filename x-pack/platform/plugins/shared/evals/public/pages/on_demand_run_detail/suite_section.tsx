/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiHorizontalRule,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { EvaluationExperimentSummary } from '@kbn/evals-common';
import {
  TERMINAL_CI_RUN_STATES,
  type CiRunCell,
  type CiRunJob,
  type CiRunShard,
  type CiRunSuiteResult,
} from '../../../common/ci_runs/ci_runs';
import {
  formatDuration,
  hasFailures,
  toStateBadgeColor,
  toStateColor,
  toStateLabel,
} from '../on_demand_runs/format';
import {
  classifyFailure,
  type FailureClassification,
} from '../../../common/ci_runs/failure_category';
import { FailureCategoryBadge } from './failure_category_badge';
import {
  AiExplainButton,
  AiExplanation,
  AiExplanationOutput,
  useCiRunExplanation,
} from './ai_explanation/ai_explanation';
import { useCiRunBaseline } from '../../hooks/use_ci_runs_api';
import { toExecutionModelId } from '../../../common/ci_runs/explain';
import { findCellExperiments, ModelResults } from './model_results';
import { runDetailStrings } from './translations';

const earliest = (values: Array<string | undefined>): string | undefined =>
  values.filter((value): value is string => Boolean(value)).sort()[0];

const latest = (values: Array<string | undefined>): string | undefined =>
  values
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);

const cellDuration = ({ shards }: CiRunCell): string => {
  const allFinished = shards.every(({ finished_at: finishedAt }) => Boolean(finishedAt));
  return formatDuration(
    earliest(shards.map(({ started_at: startedAt }) => startedAt)),
    allFinished ? latest(shards.map(({ finished_at: finishedAt }) => finishedAt)) : undefined
  );
};

const isFailed = ({ state }: CiRunShard): boolean => toStateColor(state) === 'danger';

const classifyShard = ({ state, failure_log: log }: CiRunShard) => classifyFailure({ state, log });

/** One chip per distinct failure category across a model's failed steps. */
const cellFailureClassifications = ({ shards }: CiRunCell): FailureClassification[] => {
  const byCategory = new Map<string, FailureClassification>();
  for (const shard of shards.filter(isFailed)) {
    const classification = classifyShard(shard);
    if (classification && !byCategory.has(classification.category)) {
      byCategory.set(classification.category, classification);
    }
  }
  return Array.from(byCategory.values());
};

const EIS_CONNECTOR_PREFIX = 'eis-';

/** Model name with the `eis-` connector prefix shown as a badge, full id on hover. */
const ModelName: React.FC<{ connectorId: string }> = ({ connectorId }) => {
  const isEis = connectorId.startsWith(EIS_CONNECTOR_PREFIX);
  const name = isEis ? connectorId.slice(EIS_CONNECTOR_PREFIX.length) : connectorId;
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} css={{ minWidth: 0 }}>
      <EuiFlexItem css={{ minWidth: 0 }}>
        <EuiToolTip content={connectorId}>
          <EuiTitle size="xs">
            <h4 className="eui-textTruncate" tabIndex={0}>
              {name}
            </h4>
          </EuiTitle>
        </EuiToolTip>
      </EuiFlexItem>
      {isEis && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{runDetailStrings.eisBadge}</EuiBadge>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

/** One step of a model: a header row (state, shard, duration, link) and, when it failed, its log. */
interface CellRef {
  buildNumber: number;
  suiteId: string;
  connectorId: string;
}

const ShardCard: React.FC<{ shard: CiRunShard; cellRef: CellRef }> = ({ shard, cellRef }) => {
  const failed = isFailed(shard);
  const classification = failed ? classifyShard(shard) : undefined;
  const explanation = useCiRunExplanation(cellRef.buildNumber, {
    scope: 'shard',
    suite_id: cellRef.suiteId,
    connector_id: cellRef.connectorId,
    job_id: shard.id,
  });

  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="m" data-test-subj="evalsOnDemandRunShard">
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiBadge color={toStateBadgeColor(shard.state)}>{toStateLabel(shard.state)}</EuiBadge>
        </EuiFlexItem>
        {classification && (
          <EuiFlexItem grow={false}>
            <FailureCategoryBadge classification={classification} />
          </EuiFlexItem>
        )}
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiTitle size="xxs">
            <h5 className="eui-textTruncate">{runDetailStrings.getShardLabel(shard.shard_id)}</h5>
          </EuiTitle>
        </EuiFlexItem>
        {shard.judge && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={runDetailStrings.getJudgeTooltip(shard.judge, shard.judge_source)}>
              <EuiBadge color="hollow" tabIndex={0}>
                {runDetailStrings.getJudgeBadge(shard.judge.replace(/^eis-/, ''))}
              </EuiBadge>
            </EuiToolTip>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {formatDuration(shard.started_at, shard.finished_at)}
          </EuiText>
        </EuiFlexItem>
        {shard.web_url && (
          <EuiFlexItem grow={false}>
            <EuiLink href={shard.web_url} target="_blank" external>
              {runDetailStrings.openStep}
            </EuiLink>
          </EuiFlexItem>
        )}
        {failed && (
          <EuiFlexItem grow={false}>
            <AiExplainButton
              state={explanation}
              label={runDetailStrings.explainStepButton}
              tooltip={runDetailStrings.explainStepDescription}
              size="xs"
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {failed && (
        <>
          <EuiHorizontalRule margin="s" />
          {Boolean(explanation.explain.data || explanation.explain.error) && (
            <>
              <AiExplanationOutput state={explanation} />
              <EuiSpacer size="s" />
            </>
          )}
          {shard.failure_log ? (
            <EuiAccordion
              id={`evalsOnDemandRunLog-${shard.id}`}
              buttonContent={
                <EuiText size="xs">
                  <strong>{runDetailStrings.failureLogTitle}</strong>
                </EuiText>
              }
              initialIsOpen
              paddingSize="none"
            >
              <EuiSpacer size="s" />
              <EuiCodeBlock
                language="text"
                fontSize="s"
                paddingSize="m"
                overflowHeight={260}
                isCopyable
                data-test-subj="evalsOnDemandRunFailureLog"
              >
                {shard.failure_log}
              </EuiCodeBlock>
            </EuiAccordion>
          ) : (
            <EuiText size="xs" color="subdued">
              <p>{runDetailStrings.noFailureLog}</p>
            </EuiText>
          )}
        </>
      )}
    </EuiPanel>
  );
};

const BaselineDescription: React.FC<{ suiteId: string; cell: CiRunCell }> = ({ suiteId, cell }) => {
  const modelId = cell.execution_id ? toExecutionModelId(cell.execution_id) : undefined;
  const { data, isLoading } = useCiRunBaseline({ suiteId, modelId }, { enabled: true });
  const baseline = data?.baseline;

  if (modelId && isLoading) {
    return <>{runDetailStrings.baselineLoading}</>;
  }
  if (!baseline) {
    return <>{runDetailStrings.noBaseline}</>;
  }
  const date = baseline.created_at ? new Date(baseline.created_at).toLocaleDateString() : '';
  return (
    <>
      {runDetailStrings.getBaselineDescription(baseline.schedule, date)}{' '}
      {baseline.build_url && baseline.build_number ? (
        <EuiLink href={baseline.build_url} target="_blank" external>
          {runDetailStrings.getBaselineBuild(baseline.build_number)}
        </EuiLink>
      ) : (
        <code>{baseline.execution_id}</code>
      )}
    </>
  );
};

/**
 * The model-level AI action: a model with failures gets its failures explained, a passing one
 * gets its scores compared with the latest scheduled run on main.
 */
const CellExplanation: React.FC<{ cell: CiRunCell; cellRef: CellRef }> = ({ cell, cellRef }) => {
  const request = {
    scope: 'cell',
    suite_id: cellRef.suiteId,
    connector_id: cellRef.connectorId,
  } as const;

  if (hasFailures(cell.state)) {
    return (
      <AiExplanation
        buildNumber={cellRef.buildNumber}
        request={{ ...request, focus: 'failures' }}
        label={runDetailStrings.explainFailuresButton}
        description={runDetailStrings.explainFailuresDescription}
      />
    );
  }
  return (
    <AiExplanation
      buildNumber={cellRef.buildNumber}
      request={{ ...request, focus: 'scores' }}
      label={runDetailStrings.compareWithBaselineButton}
      description={<BaselineDescription suiteId={cellRef.suiteId} cell={cell} />}
    />
  );
};

/** A model's steps, failed ones first so their logs are at the top. */
const ShardDetails: React.FC<{ cell: CiRunCell; cellRef: CellRef }> = ({ cell, cellRef }) => {
  const { shards } = cell;
  const ordered = useMemo(
    () => [...shards.filter(isFailed), ...shards.filter((shard) => !isFailed(shard))],
    [shards]
  );
  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      css={{ width: '100%' }}
      data-test-subj="evalsOnDemandRunShards"
    >
      <EuiFlexItem>
        <CellExplanation cell={cell} cellRef={cellRef} />
      </EuiFlexItem>
      {ordered.map((shard) => (
        <EuiFlexItem key={shard.id}>
          <ShardCard shard={shard} cellRef={cellRef} />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

/** Buildkite emoji shortcodes such as `:kibana:` read as noise outside Buildkite. */
const toPlainStepLabel = (label: string): string =>
  label
    .replace(/:[a-z0-9_+-]+:/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

/** A suite still waiting for its steps: a spinner and, when known, the step the build is on. */
const SuiteWaiting: React.FC<{ activeStep?: CiRunJob }> = ({ activeStep }) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="center"
    responsive={false}
    data-test-subj="evalsOnDemandSuiteWaiting"
  >
    <EuiFlexItem grow={false}>
      <EuiLoadingSpinner size="m" />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s" color="subdued">
        {activeStep
          ? runDetailStrings.getSuiteWaitingOn(
              toPlainStepLabel(activeStep.label),
              formatDuration(activeStep.started_at, undefined)
            )
          : runDetailStrings.suiteWaiting}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** One suite of a run: its state, failure triage and a row per model with results and logs. */
export const SuiteSection: React.FC<{
  buildNumber: number;
  suite: CiRunSuiteResult;
  experiments: EvaluationExperimentSummary[];
  isRunFinished: boolean;
  /** The build step running now, shown while the suite waits for its own steps. */
  activeStep?: CiRunJob;
}> = ({ buildNumber, suite, experiments, isRunFinished, activeStep }) => {
  // Failed models start expanded so their logs are visible without a click.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        suite.cells
          .filter(({ state }) => hasFailures(state))
          .map(({ connector_id: connectorId }) => connectorId)
      )
  );

  const toggle = (connectorId: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(connectorId)) {
        next.delete(connectorId);
      } else {
        next.add(connectorId);
      }
      return next;
    });

  const itemIdToExpandedRowMap = useMemo(
    () =>
      Object.fromEntries(
        suite.cells
          .filter(({ connector_id: connectorId }) => expanded.has(connectorId))
          .map((cell) => [
            cell.connector_id,
            <ShardDetails
              cell={cell}
              cellRef={{ buildNumber, suiteId: suite.suite_id, connectorId: cell.connector_id }}
            />,
          ])
      ),
    [suite.cells, suite.suite_id, buildNumber, expanded]
  );

  const columns: Array<EuiBasicTableColumn<CiRunCell>> = [
    {
      width: '40px',
      isExpander: true,
      render: ({ connector_id: connectorId }: CiRunCell) => {
        const isExpanded = expanded.has(connectorId);
        const label = isExpanded ? runDetailStrings.hideSteps : runDetailStrings.showSteps;
        return (
          <EuiToolTip content={label} disableScreenReaderOutput>
            <EuiButtonIcon
              onClick={() => toggle(connectorId)}
              aria-label={label}
              aria-expanded={isExpanded}
              iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
            />
          </EuiToolTip>
        );
      },
    },
    {
      field: 'connector_id',
      name: runDetailStrings.columnModel,
      width: '30%',
      render: (connectorId: string) => <ModelName connectorId={connectorId} />,
    },
    {
      field: 'state',
      name: runDetailStrings.columnState,
      width: '160px',
      render: (state: string) =>
        state === 'running' || state === 'failing' ? (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
            <EuiFlexItem grow={false}>
              <EuiLoadingSpinner size="s" />
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ whiteSpace: 'nowrap' }}>
              <EuiText size="s" color={state === 'failing' ? 'danger' : undefined}>
                {toStateLabel(state)}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          <EuiHealth color={toStateColor(state)} css={{ whiteSpace: 'nowrap' }}>
            {toStateLabel(state)}
          </EuiHealth>
        ),
    },
    {
      name: runDetailStrings.columnShards,
      width: '130px',
      render: ({ shards }: CiRunCell) =>
        runDetailStrings.getShardsPassed(
          shards.filter(({ state }) => state === 'passed').length,
          shards.length
        ),
    },
    {
      name: runDetailStrings.columnFailure,
      render: (cell: CiRunCell) => {
        const classifications = cellFailureClassifications(cell);
        return classifications.length > 0 ? (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {classifications.map((classification) => (
              <EuiFlexItem grow={false} key={classification.category}>
                <FailureCategoryBadge classification={classification} />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ) : (
          '-'
        );
      },
    },
    {
      name: runDetailStrings.columnDuration,
      width: '100px',
      render: (cell: CiRunCell) => cellDuration(cell),
    },
    {
      name: runDetailStrings.columnResults,
      render: ({
        connector_id: connectorId,
        execution_id: executionId,
        result_links: links,
        state,
      }: CiRunCell) => (
        <ModelResults
          links={links}
          experiments={findCellExperiments(experiments, {
            suiteId: suite.suite_id,
            connectorId,
            executionId,
          })}
          isFinished={isRunFinished || TERMINAL_CI_RUN_STATES.has(state)}
        />
      ),
    },
  ];

  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj={`evalsOnDemandSuite-${suite.suite_id}`}>
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>{suite.suite_id}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiHealth color={toStateColor(suite.state)}>{toStateLabel(suite.state)}</EuiHealth>
        </EuiFlexItem>
      </EuiFlexGroup>
      {suite.triage && (
        <>
          <EuiSpacer size="m" />
          <KbnDangerCallout
            title={runDetailStrings.triageTitle}
            data-test-subj="evalsOnDemandRunTriage"
            text={
              <EuiText size="s" css={{ whiteSpace: 'pre-wrap' }}>
                {suite.triage}
              </EuiText>
            }
          />
        </>
      )}
      <EuiSpacer size="m" />
      {suite.cells.length === 0 && !isRunFinished && <SuiteWaiting activeStep={activeStep} />}
      {suite.cells.length === 0 && isRunFinished && (
        <EuiText size="s" color="subdued">
          <p>
            {suite.state === 'canceled'
              ? runDetailStrings.suiteCanceledBeforeStart
              : suite.state === 'not_run'
                ? runDetailStrings.suiteNotRun
                : runDetailStrings.suiteWaiting}
          </p>
        </EuiText>
      )}
      {suite.cells.length > 0 && (
        <EuiBasicTable<CiRunCell>
          tableCaption={suite.suite_id}
          items={suite.cells}
          itemId="connector_id"
          itemIdToExpandedRowMap={itemIdToExpandedRowMap}
          columns={columns}
          rowProps={({ connector_id: connectorId }: CiRunCell) => ({
            // Links and buttons in the row (results, the expander) keep their own behavior.
            onClick: (event: React.MouseEvent<HTMLElement>) => {
              if ((event.target as HTMLElement).closest('a, button')) return;
              toggle(connectorId);
            },
            style: { cursor: 'pointer' },
          })}
        />
      )}
    </EuiPanel>
  );
};
