/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiComboBox,
  EuiEmptyPrompt,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiPageSection,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type EuiBasicTableColumn,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useHistory, useLocation } from 'react-router-dom';
import type {
  GetModelLeaderboardResponse,
  LeaderboardModel,
  LeaderboardSlice,
} from '@kbn/evals-common';
import { useModelLeaderboard } from '../../hooks/use_evals_api';
import { getErrorMessage } from '../../utils/get_error_message';
import * as i18n from './translations';

const SUITES_PARAM = 'suites';
const DAY_OPTIONS = [7, 14, 30, 60, 90] as const;
const COVERAGE_OPTIONS = [0.5, 0.7, 0.8, 0.9, 1] as const;
const DEFAULT_DAYS = 30;
const DEFAULT_BRANCH = 'main';
const DEFAULT_LATEST_RUNS = 3;
const DEFAULT_MIN_COVERAGE = 0.8;
const MAX_LATEST_RUNS = 20;

const formatPercent = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;

const formatMean = (value: number | null): string => (value === null ? '—' : value.toFixed(3));

const formatRank = ({ rank, rankLower, rankUpper }: LeaderboardModel): string => {
  if (rank === null) {
    return '—';
  }
  if (rankLower === null || rankUpper === null || rankLower === rankUpper) {
    return String(rank);
  }
  return `${rank} (${rankLower}–${rankUpper})`;
};

const formatScore = ({ score, scoreLower, scoreUpper }: LeaderboardModel): string => {
  if (score === null) {
    return '—';
  }
  if (scoreLower === null || scoreUpper === null) {
    return formatPercent(score);
  }
  return `${formatPercent(score)} (${formatPercent(scoreLower)}–${formatPercent(scoreUpper)})`;
};

const useSelectedSuites = (): [string[], (suites: string[]) => void] => {
  const history = useHistory();
  const { search, pathname } = useLocation();
  const selected = useMemo(
    () =>
      (new URLSearchParams(search).get(SUITES_PARAM) ?? '')
        .split(',')
        .filter((suiteId) => suiteId.length > 0),
    [search]
  );
  const setSelected = useCallback(
    (suites: string[]) => {
      const params = new URLSearchParams(search);
      if (suites.length > 0) {
        params.set(SUITES_PARAM, suites.join(','));
      } else {
        params.delete(SUITES_PARAM);
      }
      history.replace({ pathname, search: params.toString() });
    },
    [history, pathname, search]
  );
  return [selected, setSelected];
};

const SliceMeansTable: React.FC<{ model: LeaderboardModel; slices: LeaderboardSlice[] }> = ({
  model,
  slices,
}) => {
  const slicesById = useMemo(
    () => new Map(slices.map((slice) => [slice.sliceId, slice])),
    [slices]
  );
  const rows = model.sliceMeans.flatMap((sliceMean) => {
    const slice = slicesById.get(sliceMean.sliceId);
    return slice ? [{ ...sliceMean, slice }] : [];
  });
  const columns: Array<EuiBasicTableColumn<(typeof rows)[number]>> = [
    { name: i18n.COLUMN_SUITE, render: ({ slice }: (typeof rows)[number]) => slice.suiteId },
    { name: i18n.COLUMN_DATASET, render: ({ slice }: (typeof rows)[number]) => slice.datasetName },
    {
      name: i18n.COLUMN_EVALUATOR,
      render: ({ slice }: (typeof rows)[number]) =>
        slice.ranked ? (
          slice.evaluatorName
        ) : (
          <EuiText size="s" color="subdued">
            {slice.evaluatorName}
          </EuiText>
        ),
    },
    {
      field: 'mean',
      name: i18n.COLUMN_MEAN,
      align: 'right',
      render: (value: number | null) => formatMean(value),
    },
    { field: 'examples', name: i18n.COLUMN_EXAMPLES, align: 'right' },
  ];
  return (
    <EuiBasicTable
      tableCaption={i18n.SLICES_TITLE}
      items={rows}
      columns={columns}
      compressed
      data-test-subj="evalsLeaderboardSliceMeans"
    />
  );
};

const HeadToHeadTable: React.FC<{
  headToHead: GetModelLeaderboardResponse['headToHead'];
  modelIds: string[];
}> = ({ headToHead, modelIds }) => {
  const winRates = useMemo(
    () =>
      new Map(
        headToHead.map(({ modelId, opponentId, winRate }) => [`${modelId}\0${opponentId}`, winRate])
      ),
    [headToHead]
  );
  const columns: Array<EuiBasicTableColumn<{ modelId: string }>> = [
    { field: 'modelId', name: i18n.COLUMN_MODEL },
    ...modelIds.map((opponentId): EuiBasicTableColumn<{ modelId: string }> => ({
      name: opponentId,
      align: 'right',
      render: ({ modelId }: { modelId: string }) =>
        modelId === opponentId ? '—' : formatPercent(winRates.get(`${modelId}\0${opponentId}`)),
    })),
  ];
  return (
    <EuiBasicTable
      tableCaption={i18n.HEAD_TO_HEAD_TITLE}
      items={modelIds.map((modelId) => ({ modelId }))}
      columns={columns}
      compressed
      data-test-subj="evalsLeaderboardHeadToHead"
    />
  );
};

const SlicesTable: React.FC<{ slices: LeaderboardSlice[] }> = ({ slices }) => {
  const columns: Array<EuiBasicTableColumn<LeaderboardSlice>> = [
    { field: 'suiteId', name: i18n.COLUMN_SUITE, sortable: true },
    { field: 'datasetName', name: i18n.COLUMN_DATASET, sortable: true },
    { field: 'evaluatorName', name: i18n.COLUMN_EVALUATOR, sortable: true },
    {
      name: i18n.COLUMN_STATUS,
      render: ({ ranked, unrankedReason }: LeaderboardSlice) =>
        ranked || !unrankedReason ? i18n.RANKED_YES : i18n.getUnrankedReason(unrankedReason),
    },
    { field: 'sharedExamples', name: i18n.COLUMN_SHARED_EXAMPLES, align: 'right', sortable: true },
    {
      field: 'judgeModels',
      name: i18n.COLUMN_JUDGES,
      render: (judgeModels: string[]) => (
        <EuiFlexGroup gutterSize="xs" wrap responsive={false} alignItems="center">
          {judgeModels.map((judge) => (
            <EuiFlexItem grow={false} key={judge}>
              <EuiBadge color="hollow">{judge}</EuiBadge>
            </EuiFlexItem>
          ))}
          {judgeModels.length > 1 && (
            <EuiFlexItem grow={false}>
              <EuiIconTip type="warning" color="warning" content={i18n.MIXED_JUDGES_TOOLTIP} />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      ),
    },
  ];
  return (
    <EuiBasicTable
      tableCaption={i18n.SLICES_TITLE}
      items={slices}
      columns={columns}
      compressed
      data-test-subj="evalsLeaderboardSlices"
    />
  );
};

export const LeaderboardPage: React.FC = () => {
  const [selectedSuites, setSelectedSuites] = useSelectedSuites();
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [branchDraft, setBranchDraft] = useState(DEFAULT_BRANCH);
  const [branch, setBranch] = useState(DEFAULT_BRANCH);
  const [ciOnly, setCiOnly] = useState(true);
  const [latestRuns, setLatestRuns] = useState(DEFAULT_LATEST_RUNS);
  const [minCoverage, setMinCoverage] = useState(DEFAULT_MIN_COVERAGE);
  const [expandedModelIds, setExpandedModelIds] = useState<Set<string>>(new Set());

  const { data, isFetching, error } = useModelLeaderboard({
    suite_ids: selectedSuites,
    from: `now-${days}d`,
    to: 'now',
    ...(branch.length > 0 && { branch }),
    ci_only: ciOnly,
    latest_runs_per_example: latestRuns,
    min_coverage: minCoverage,
  });

  const suiteOptions = useMemo(
    () =>
      [...new Set([...(data?.availableSuites ?? []), ...selectedSuites])]
        .sort()
        .map((suiteId): EuiComboBoxOptionOption<string> => ({ label: suiteId, value: suiteId })),
    [data?.availableSuites, selectedSuites]
  );

  const models = useMemo(() => data?.models ?? [], [data?.models]);
  const slices = useMemo(() => data?.slices ?? [], [data?.slices]);
  const rankedModelIds = useMemo(
    () => models.filter(({ status }) => status === 'ranked').map(({ modelId }) => modelId),
    [models]
  );
  const showSuiteColumns = selectedSuites.length > 1;

  const toggleExpanded = useCallback((modelId: string) => {
    setExpandedModelIds((current) => {
      const next = new Set(current);
      if (next.has(modelId)) {
        next.delete(modelId);
      } else {
        next.add(modelId);
      }
      return next;
    });
  }, []);

  const columns = useMemo((): Array<EuiBasicTableColumn<LeaderboardModel>> => {
    const suiteIds = models[0]?.suiteScores.map(({ suiteId }) => suiteId) ?? [];
    return [
      {
        width: '40px',
        isExpander: true,
        render: ({ modelId }: LeaderboardModel) => {
          const isExpanded = expandedModelIds.has(modelId);
          const label = isExpanded ? i18n.COLLAPSE_ROW : i18n.EXPAND_ROW;
          return (
            <EuiToolTip content={label} disableScreenReaderOutput>
              <EuiButtonIcon
                onClick={() => toggleExpanded(modelId)}
                aria-label={label}
                iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
              />
            </EuiToolTip>
          );
        },
      },
      {
        name: (
          <EuiToolTip content={i18n.COLUMN_RANK_TOOLTIP}>
            <span tabIndex={0}>{i18n.COLUMN_RANK}</span>
          </EuiToolTip>
        ),
        width: '110px',
        render: (model: LeaderboardModel) => formatRank(model),
      },
      {
        field: 'modelId',
        name: i18n.COLUMN_MODEL,
        render: (modelId: string, { status }: LeaderboardModel) => (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>{modelId}</EuiFlexItem>
            {status === 'provisional' && (
              <EuiFlexItem grow={false}>
                <EuiToolTip content={i18n.PROVISIONAL_TOOLTIP}>
                  <EuiBadge color="warning" tabIndex={0}>
                    {i18n.PROVISIONAL_BADGE}
                  </EuiBadge>
                </EuiToolTip>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        ),
      },
      {
        name: i18n.COLUMN_SCORE,
        align: 'right',
        render: (model: LeaderboardModel) => <strong>{formatScore(model)}</strong>,
      },
      ...(showSuiteColumns
        ? suiteIds.map((suiteId): EuiBasicTableColumn<LeaderboardModel> => ({
            name: suiteId,
            align: 'right',
            render: ({ suiteScores }: LeaderboardModel) =>
              formatPercent(
                suiteScores.find((suiteScore) => suiteScore.suiteId === suiteId)?.score
              ),
          }))
        : []),
      {
        field: 'coverage',
        name: i18n.COLUMN_COVERAGE,
        align: 'right',
        render: (coverage: number) => formatPercent(coverage),
      },
      {
        name: i18n.COLUMN_RUNS,
        align: 'right',
        render: ({ runs, partialRuns, scoreCount }: LeaderboardModel) => (
          <EuiToolTip content={i18n.getRunsTooltip(partialRuns, scoreCount)}>
            <span tabIndex={0}>
              {runs}
              {partialRuns > 0 && (
                <EuiText size="xs" color="subdued" component="span">
                  {` · ${i18n.getPartialRuns(partialRuns)}`}
                </EuiText>
              )}
            </span>
          </EuiToolTip>
        ),
      },
    ];
  }, [expandedModelIds, models, showSuiteColumns, toggleExpanded]);

  const expandedRows = useMemo(
    () =>
      Object.fromEntries(
        models
          .filter(({ modelId }) => expandedModelIds.has(modelId))
          .map((model) => [model.modelId, <SliceMeansTable model={model} slices={slices} />])
      ),
    [expandedModelIds, models, slices]
  );

  const renderBody = () => {
    if (error) {
      return (
        <KbnDangerCallout
          announceOnMount
          size="s"
          title={i18n.LOAD_ERROR_TITLE}
          text={<p>{getErrorMessage(error)}</p>}
        />
      );
    }
    if (selectedSuites.length === 0) {
      return (
        <EuiEmptyPrompt
          iconType="table"
          title={<h3>{i18n.NO_SUITES_TITLE}</h3>}
          body={<p>{i18n.NO_SUITES_BODY}</p>}
        />
      );
    }
    if (!isFetching && models.length === 0) {
      return <EuiEmptyPrompt iconType="magnify" title={<h3>{i18n.NO_MODELS_TITLE}</h3>} />;
    }
    return (
      <>
        {data?.truncated && (
          <>
            <KbnWarningCallout
              announceOnMount
              size="s"
              title={i18n.TRUNCATED_TITLE}
              text={i18n.TRUNCATED_BODY}
            />
            <EuiSpacer size="m" />
          </>
        )}
        {!isFetching && models.length > 0 && rankedModelIds.length < 2 && (
          <>
            <KbnWarningCallout
              size="s"
              title={i18n.TOO_FEW_RANKED_TITLE}
              text={i18n.TOO_FEW_RANKED_BODY}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiBasicTable
          tableCaption={i18n.COLUMN_MODEL}
          items={models}
          itemId="modelId"
          itemIdToExpandedRowMap={expandedRows}
          columns={columns}
          loading={isFetching}
          data-test-subj="evalsLeaderboardTable"
        />
        {rankedModelIds.length >= 2 && (
          <>
            <EuiSpacer size="l" />
            <EuiTitle size="xs">
              <h3>{i18n.HEAD_TO_HEAD_TITLE}</h3>
            </EuiTitle>
            <EuiText size="xs" color="subdued">
              {i18n.HEAD_TO_HEAD_DESCRIPTION}
            </EuiText>
            <EuiSpacer size="s" />
            <HeadToHeadTable headToHead={data?.headToHead ?? []} modelIds={rankedModelIds} />
          </>
        )}
        <EuiSpacer size="l" />
        <EuiTitle size="xs">
          <h3>{i18n.SLICES_TITLE}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <SlicesTable slices={slices} />
      </>
    );
  };

  return (
    <EuiPageSection paddingSize="none" data-test-subj="evalsLeaderboardPage">
      <EuiPanel hasBorder paddingSize="m">
        <EuiFlexGroup gutterSize="m" wrap alignItems="flexEnd">
          <EuiFlexItem grow={3} css={{ minWidth: 320 }}>
            <EuiFormRow label={i18n.SUITES_LABEL} fullWidth>
              <EuiComboBox
                fullWidth
                placeholder={i18n.SUITES_PLACEHOLDER}
                options={suiteOptions}
                selectedOptions={selectedSuites.map((suiteId) => ({
                  label: suiteId,
                  value: suiteId,
                }))}
                onChange={(options) => setSelectedSuites(options.map(({ label }) => label))}
                data-test-subj="evalsLeaderboardSuites"
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow label={i18n.TIME_RANGE_LABEL}>
              <EuiSelect
                options={DAY_OPTIONS.map((value) => ({
                  value,
                  text: i18n.getLastDaysOption(value),
                }))}
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow label={i18n.BRANCH_LABEL} helpText={i18n.BRANCH_HELP}>
              <EuiFieldText
                value={branchDraft}
                onChange={(event) => setBranchDraft(event.target.value)}
                onBlur={() => setBranch(branchDraft.trim())}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    setBranch(branchDraft.trim());
                  }
                }}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow label={i18n.LATEST_RUNS_LABEL} helpText={i18n.LATEST_RUNS_HELP}>
              <EuiFieldNumber
                min={1}
                max={MAX_LATEST_RUNS}
                value={latestRuns}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isInteger(value) && value >= 1 && value <= MAX_LATEST_RUNS) {
                    setLatestRuns(value);
                  }
                }}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow label={i18n.MIN_COVERAGE_LABEL}>
              <EuiSelect
                options={COVERAGE_OPTIONS.map((value) => ({ value, text: formatPercent(value) }))}
                value={minCoverage}
                onChange={(event) => setMinCoverage(Number(event.target.value))}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiFormRow hasEmptyLabelSpace>
              <EuiSwitch
                label={i18n.CI_ONLY_LABEL}
                checked={ciOnly}
                onChange={(event) => setCiOnly(event.target.checked)}
              />
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiPanel>
      <EuiSpacer size="m" />
      <KbnInfoCallout size="s" title={i18n.METHOD_TITLE} text={i18n.METHOD_BODY} />
      <EuiSpacer size="m" />
      {renderBody()}
    </EuiPageSection>
  );
};
