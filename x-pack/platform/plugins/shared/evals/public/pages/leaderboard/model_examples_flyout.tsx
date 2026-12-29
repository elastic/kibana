/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiInMemoryTable,
  EuiLink,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import {
  LEADERBOARD_COMPLETION_EVALUATOR,
  type LeaderboardDataset,
  type LeaderboardEvaluator,
  type LeaderboardExample,
} from '@kbn/evals-common';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useHistory } from 'react-router-dom';
import { useLeaderboardExamples, type LeaderboardExamplesFilters } from '../../hooks/use_evals_api';
import { getErrorMessage } from '../../utils/get_error_message';
import { formatValue, getEvaluatorFormat, isQualityEvaluator } from './leaderboard_helpers';
import * as i18n from './translations';

/** What was clicked: a model, and optionally the suite, evaluator and dataset of a cell. */
export interface ExamplesTarget {
  modelId: string;
  suiteId: string;
  evaluatorName?: string;
  datasetId?: string;
}

const ALL_DATASETS = '';
const ALL_EVALUATORS = '';
const TEXT_COLUMN_MAX_WIDTH = 220;
const NO_WRAP = { whiteSpace: 'nowrap' } as const;

interface AppLocation {
  pathname: string;
  search?: string;
}

/** A link to another page of the Evals app that also opens in a new tab on Cmd/Ctrl+click. */
const AppLink: React.FC<{ to: AppLocation; truncate?: boolean; children: React.ReactNode }> = ({
  to,
  truncate = false,
  children,
}) => {
  const history = useHistory();
  return (
    <EuiLink
      css={
        truncate
          ? {
              ...NO_WRAP,
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              maxWidth: TEXT_COLUMN_MAX_WIDTH,
            }
          : NO_WRAP
      }
      href={history.createHref(to)}
      onClick={(event: React.MouseEvent) => {
        if (event.metaKey || event.ctrlKey) {
          return;
        }
        event.preventDefault();
        history.push(to);
      }}
    >
      {children}
    </EuiLink>
  );
};

const datasetLocation = (datasetId: string): AppLocation => ({
  pathname: `/datasets/${encodeURIComponent(datasetId)}`,
});

/** The experiment page of an example's latest run, opened on that example. */
const latestRunLocation = ({
  latestExperimentId,
  latestExecutionId,
  datasetId,
  exampleId,
}: LeaderboardExample): AppLocation => ({
  pathname: `/experiments/${encodeURIComponent(latestExperimentId)}`,
  search: new URLSearchParams({
    execution_id: latestExecutionId,
    dataset_id: datasetId,
    example_id: exampleId,
  }).toString(),
});

/** A long id or name as a link, cut to one line with the full text in a tooltip. */
const TruncatedLink: React.FC<{ text: string; to: AppLocation }> = ({ text, to }) => (
  <EuiToolTip content={text} anchorProps={{ css: { maxWidth: TEXT_COLUMN_MAX_WIDTH } }}>
    <AppLink to={to} truncate>
      {text}
    </AppLink>
  </EuiToolTip>
);

const suiteEvaluators = (evaluators: LeaderboardEvaluator[], suiteId: string) =>
  evaluators
    .filter(
      (evaluator) =>
        evaluator.suiteId === suiteId &&
        evaluator.evaluatorName !== LEADERBOARD_COMPLETION_EVALUATOR
    )
    .sort((a, b) => Number(isQualityEvaluator(b)) - Number(isQualityEvaluator(a)));

const getScore = ({ scores }: LeaderboardExample, evaluatorName: string | undefined) =>
  scores.find((score) => score.evaluatorName === evaluatorName)?.mean ?? null;

/** The examples behind one model's leaderboard scores on one suite. */
export const ModelExamplesFlyout: React.FC<{
  target: ExamplesTarget;
  suites: string[];
  evaluators: LeaderboardEvaluator[];
  datasets: LeaderboardDataset[];
  filters: Omit<LeaderboardExamplesFilters, 'suite_id' | 'model_id'>;
  onClose: () => void;
}> = ({ target, suites, evaluators, datasets, filters, onClose }) => {
  const titleId = useGeneratedHtmlId();
  const [suiteId, setSuiteId] = useState(target.suiteId);
  const [datasetId, setDatasetId] = useState(target.datasetId ?? ALL_DATASETS);
  const [evaluatorChoice, setEvaluatorChoice] = useState(target.evaluatorName ?? ALL_EVALUATORS);
  const suiteDatasets = datasets.filter((dataset) => dataset.suiteId === suiteId);

  const { data, isFetching, error } = useLeaderboardExamples({
    ...filters,
    ...(datasetId !== ALL_DATASETS && { dataset_ids: [datasetId] }),
    suite_id: suiteId,
    model_id: target.modelId,
  });
  const examples = useMemo(() => data?.examples ?? [], [data?.examples]);
  // A suite's evaluators can belong to different datasets, so only offer the ones that scored
  // the examples shown.
  const evaluatorOptions = useMemo(() => {
    const scored = new Set(
      examples.flatMap(({ scores }) => scores.map(({ evaluatorName }) => evaluatorName))
    );
    const options = suiteEvaluators(evaluators, suiteId);
    return scored.size === 0
      ? options
      : options.filter(({ evaluatorName }) => scored.has(evaluatorName));
  }, [evaluators, suiteId, examples]);
  const chosen = evaluatorOptions.find(({ evaluatorName }) => evaluatorName === evaluatorChoice);
  // A chosen evaluator that no longer scores the examples shown falls back to all of them.
  const shownEvaluators = chosen ? [chosen] : evaluatorOptions;
  const failing = examples.filter(({ failedRuns }) => failedRuns > 0).length;

  const columns: Array<EuiBasicTableColumn<LeaderboardExample>> = [
    ...(datasetId === ALL_DATASETS
      ? [
          {
            field: 'datasetName',
            name: i18n.EXAMPLES_DATASET_LABEL,
            sortable: true,
            render: (datasetName: string, example: LeaderboardExample) => (
              <TruncatedLink text={datasetName} to={datasetLocation(example.datasetId)} />
            ),
          },
        ]
      : []),
    {
      field: 'exampleId',
      name: i18n.EXAMPLES_COLUMN_EXAMPLE,
      sortable: true,
      render: (exampleId: string, example: LeaderboardExample) => (
        <TruncatedLink text={exampleId} to={datasetLocation(example.datasetId)} />
      ),
    },
    {
      name: i18n.EXAMPLES_COLUMN_LATEST_RUN,
      render: (example: LeaderboardExample) => (
        <AppLink to={latestRunLocation(example)}>{i18n.EXAMPLES_OPEN}</AppLink>
      ),
    },
    ...shownEvaluators.map((evaluator): EuiBasicTableColumn<LeaderboardExample> => ({
      name: evaluator.evaluatorName,
      align: 'right',
      sortable: (example) => getScore(example, evaluator.evaluatorName) ?? -Infinity,
      render: (example: LeaderboardExample) => (
        <span css={NO_WRAP}>
          {formatValue(getEvaluatorFormat(evaluator), getScore(example, evaluator.evaluatorName))}
        </span>
      ),
    })),
    {
      name: i18n.EXAMPLES_COLUMN_RUNS,
      align: 'right',
      sortable: ({ failedRuns, runs }) => failedRuns / runs,
      render: ({ runs, failedRuns }: LeaderboardExample) => (
        <div css={{ ...NO_WRAP, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
          <div>{i18n.getExamplesRuns(runs - failedRuns, runs)}</div>
          {failedRuns > 0 && (
            <EuiText size="xs" color="danger">
              {i18n.getFailedRunsLabel(failedRuns)}
            </EuiText>
          )}
        </div>
      ),
    },
  ];

  return (
    <EuiFlyout
      onClose={onClose}
      size="l"
      aria-labelledby={titleId}
      data-test-subj="evalsLeaderboardExamplesFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{i18n.getExamplesFlyoutTitle(target.modelId)}</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <p>{i18n.EXAMPLES_FLYOUT_DESCRIPTION}</p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="s" responsive={false} wrap>
          {suites.length > 1 && (
            <EuiFlexItem grow={false}>
              <EuiSelect
                compressed
                prepend={i18n.EXAMPLES_SUITE_LABEL}
                aria-label={i18n.EXAMPLES_SUITE_LABEL}
                options={suites.map((suite) => ({ value: suite, text: suite }))}
                value={suiteId}
                onChange={(event) => {
                  setSuiteId(event.target.value);
                  setDatasetId(ALL_DATASETS);
                  setEvaluatorChoice(ALL_EVALUATORS);
                }}
              />
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiSelect
              compressed
              prepend={i18n.EXAMPLES_DATASET_LABEL}
              aria-label={i18n.EXAMPLES_DATASET_LABEL}
              options={[
                { value: ALL_DATASETS, text: i18n.EXAMPLES_ALL_DATASETS },
                ...suiteDatasets.map((dataset) => ({
                  value: dataset.datasetId,
                  text: dataset.datasetName,
                })),
              ]}
              value={datasetId}
              onChange={(event) => setDatasetId(event.target.value)}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiSelect
              compressed
              prepend={i18n.EXAMPLES_EVALUATOR_LABEL}
              aria-label={i18n.EXAMPLES_EVALUATOR_LABEL}
              options={[
                { value: ALL_EVALUATORS, text: i18n.EXAMPLES_ALL_EVALUATORS },
                ...evaluatorOptions.map(({ evaluatorName }) => ({
                  value: evaluatorName,
                  text: evaluatorName,
                })),
              ]}
              value={chosen?.evaluatorName ?? ALL_EVALUATORS}
              onChange={(event) => setEvaluatorChoice(event.target.value)}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {error ? (
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={i18n.EXAMPLES_LOAD_ERROR}
            text={<p>{getErrorMessage(error)}</p>}
          />
        ) : (
          <>
            {data?.truncated && (
              <>
                <KbnWarningCallout size="s" title={i18n.EXAMPLES_TRUNCATED} />
                <EuiSpacer size="s" />
              </>
            )}
            {data && (
              <>
                <EuiText size="s" color="subdued">
                  {i18n.getExamplesSummary(examples.length, failing)}
                </EuiText>
                <EuiSpacer size="s" />
              </>
            )}
            <div css={{ overflowX: 'auto' }}>
              <EuiInMemoryTable
                tableCaption={i18n.getExamplesFlyoutTitle(target.modelId)}
                items={examples}
                itemId={({ datasetId: dataset, exampleId }) => `${dataset}|${exampleId}`}
                columns={columns}
                tableLayout="auto"
                responsiveBreakpoint={false}
                loading={isFetching}
                noItemsMessage={isFetching ? undefined : i18n.EXAMPLES_EMPTY}
                pagination={{ pageSizeOptions: [25, 50, 100], initialPageSize: 25 }}
                sorting
                data-test-subj="evalsLeaderboardExamplesTable"
              />
            </div>
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
