/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import useLocalStorage from 'react-use/lib/useLocalStorage';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonGroup,
  EuiComboBox,
  EuiPopover,
  EuiPopoverTitle,
  useGeneratedHtmlId,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiButtonEmpty,
  EuiPanel,
  EuiScreenReaderOnly,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
  transparentize,
  useEuiTheme,
  type EuiBasicTableColumn,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import type { LeaderboardEvaluator, LeaderboardModel, LeaderboardSlice } from '@kbn/evals-common';
import {
  BY_SUITE,
  buildScorecardSections,
  formatInterval,
  formatPercent,
  getRunsHint,
  formatScorecardValue,
  getCellIntensity,
  getColumnWinRates,
  anyMissingExamples,
  getCompletion,
  getCostQualityPoints,
  hasMissingExamples,
  LOW_COMPLETION_RATE,
  type ScorecardColumn,
  type ScorecardSection,
  type ScorecardView,
} from './leaderboard_helpers';
import { CostQualityChart } from './cost_quality_chart';
import type { ExamplesTarget } from './model_examples_flyout';
import * as i18n from './translations';

/** Per suite, the datasets to show first when grouping by dataset, in order. */
const PINNED_DATASETS_STORAGE_KEY = 'evals.leaderboard.pinnedDatasets';
const GROUP_BY_DATASET_STORAGE_KEY = 'evals.leaderboard.groupByDataset';
const SHOW_FIRST_BUTTON_WIDTH = 480;
const SHOW_FIRST_POPOVER_WIDTH = 480;
const ROW_HEIGHT = 52;
const HEADER_HEIGHT = 20;
const MODEL_COLUMN_MIN_WIDTH = 240;
const SCORE_CELL_MIN_WIDTH = 72;
const MIN_CELL_ALPHA = 0.06;
const MAX_CELL_ALPHA = 0.45;

const FixedHeight: React.FC<{ height: number; alignEnd?: boolean; children: React.ReactNode }> = ({
  height,
  alignEnd = false,
  children,
}) => (
  <div
    css={{
      height,
      width: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: alignEnd ? 'flex-end' : 'flex-start',
    }}
  >
    {children}
  </div>
);

const HeaderWithTip: React.FC<{ label: string; tip: string }> = ({ label, tip }) => (
  <EuiFlexGroup
    gutterSize="xs"
    alignItems="center"
    responsive={false}
    wrap={false}
    css={{ whiteSpace: 'nowrap' }}
  >
    <EuiFlexItem grow={false}>{label}</EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiIconTip type="info" color="subdued" size="s" content={tip} />
    </EuiFlexItem>
  </EuiFlexGroup>
);

const getColumnTooltip = (column: ScorecardColumn): string => {
  const lowerIsBetter = column.direction === 'minimize';
  const neutral = column.direction === 'neutral';
  switch (column.kind) {
    case 'suite':
      return i18n.getSuiteColumnTooltip(column.suiteId);
    case 'dataset_evaluator':
      return i18n.getDatasetEvaluatorTooltip(
        column.label,
        column.datasetName ?? '',
        lowerIsBetter,
        neutral
      );
    case 'evaluator':
      return i18n.getEvaluatorTooltip(column.label, column.datasets ?? 1, lowerIsBetter, neutral);
  }
};

/** The Overall score with its 95% interval below it; the tooltip gives the rank range and hint. */
const OverallCell: React.FC<{ model: LeaderboardModel }> = ({ model }) => {
  const interval = formatInterval(model);
  const { rankLower, rankUpper } = model;
  if (!interval || rankLower === null || rankUpper === null) {
    return <strong>{formatPercent(model.score)}</strong>;
  }
  const hint = getRunsHint(model);
  return (
    <EuiToolTip
      content={
        <>
          <p>{i18n.getIntervalTooltip({ interval, rankLower, rankUpper })}</p>
          {hint && (
            <p>{hint === 'more_runs' ? i18n.RUNS_HINT_MORE_RUNS : i18n.RUNS_HINT_MORE_EXAMPLES}</p>
          )}
        </>
      }
    >
      <div tabIndex={0} css={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        <strong>{formatPercent(model.score)}</strong>
        <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
          {interval}
        </EuiText>
      </div>
    </EuiToolTip>
  );
};

const TIER_BADGE_COLORS: Readonly<Record<number, 'success' | 'primary'>> = {
  1: 'success',
  2: 'primary',
};

const TierBadge: React.FC<{ model: LeaderboardModel }> = ({ model }) => {
  if (model.status === 'provisional') {
    return (
      <EuiToolTip content={i18n.getNotEnoughDataTooltip(formatPercent(model.coverage))}>
        <EuiBadge color="warning" tabIndex={0}>
          {i18n.NOT_ENOUGH_DATA_BADGE}
        </EuiBadge>
      </EuiToolTip>
    );
  }
  if (model.tier === null) {
    return null;
  }
  return (
    <EuiBadge color={TIER_BADGE_COLORS[model.tier] ?? 'hollow'}>
      {i18n.getTierBadge(model.tier)}
    </EuiBadge>
  );
};

const CompletionCell: React.FC<{ completion: { completed: number; total: number } | null }> = ({
  completion,
}) => {
  const { euiTheme } = useEuiTheme();
  if (!completion || completion.total === 0) {
    return <span>—</span>;
  }
  const { completed, total } = completion;
  const rate = completed / total;
  const failed = total - completed;
  const value = (
    <EuiFlexItem grow={false} css={{ whiteSpace: 'nowrap' }}>
      {i18n.getCompletionValue(completed, total, formatPercent(rate))}
    </EuiFlexItem>
  );
  if (failed === 0) {
    return (
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        justifyContent="flexEnd"
        responsive={false}
        wrap={false}
        css={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {value}
      </EuiFlexGroup>
    );
  }
  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      alignItems="flexEnd"
      responsive={false}
      css={{ fontVariantNumeric: 'tabular-nums' }}
    >
      <EuiFlexItem grow={false}>
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          wrap={false}
          css={{ color: euiTheme.colors.textDanger }}
        >
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="error"
              color="danger"
              size="s"
              content={
                rate < LOW_COMPLETION_RATE
                  ? `${i18n.getFailedRunsTooltip(failed, total)} ${i18n.getLowCompletionTooltip(
                      completed
                    )}`
                  : i18n.getFailedRunsTooltip(failed, total)
              }
            />
          </EuiFlexItem>
          {value}
        </EuiFlexGroup>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="danger" css={{ whiteSpace: 'nowrap' }}>
          {i18n.getFailedRunsLabel(failed)}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

const ScoreCell: React.FC<{
  column: ScorecardColumn;
  models: LeaderboardModel[];
  model: LeaderboardModel;
  onShowExamples?: () => void;
}> = ({ column, models, model, onShowExamples }) => {
  const { euiTheme } = useEuiTheme();
  const { value, examples } = column.value(model);
  const intensity = getCellIntensity(column, models, model);
  const formatted = formatScorecardValue(column, value);
  const partial = hasMissingExamples(model, column);
  const label =
    model.status === 'provisional' ? (
      <EuiText size="s" color="subdued" component="span">
        {formatted}
      </EuiText>
    ) : (
      formatted
    );
  const text =
    onShowExamples && value !== null ? (
      <EuiButtonEmpty
        size="xs"
        flush="both"
        color="text"
        onClick={onShowExamples}
        aria-label={i18n.getShowScoreExamplesLabel({
          score: formatted,
          column: column.label,
          modelId: model.modelId,
        })}
      >
        {label}
      </EuiButtonEmpty>
    ) : (
      <span tabIndex={examples === undefined ? undefined : 0}>{label}</span>
    );
  return (
    <div
      css={{
        width: '100%',
        minWidth: SCORE_CELL_MIN_WIDTH,
        textAlign: 'right',
        fontVariantNumeric: 'tabular-nums',
        padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
        borderRadius: euiTheme.border.radius.small,
        backgroundColor:
          intensity === undefined
            ? undefined
            : transparentize(
                partial ? euiTheme.colors.warning : euiTheme.colors.success,
                MIN_CELL_ALPHA + intensity * (MAX_CELL_ALPHA - MIN_CELL_ALPHA)
              ),
      }}
    >
      {examples === undefined ? (
        text
      ) : (
        <EuiToolTip
          content={
            <>
              <p>
                {partial && column.sharedExamples !== undefined
                  ? i18n.getPartialCellTooltip(examples, column.sharedExamples)
                  : i18n.getCellTooltip(examples)}
              </p>
              {onShowExamples && (
                <p css={{ marginTop: euiTheme.size.xs }}>{i18n.CELL_DRILLDOWN_HINT}</p>
              )}
            </>
          }
        >
          {text}
        </EuiToolTip>
      )}
    </div>
  );
};

/**
 * Two tables sharing rows: the model columns stay put while the score columns scroll, since
 * EuiBasicTable has no sticky data columns. Every cell has a fixed height so the rows line up.
 * The score columns repeat the model as a visually hidden row header, so screen readers can name
 * the row of every score.
 */
const ScoreTable: React.FC<{
  models: LeaderboardModel[];
  section: ScorecardSection;
  view: ScorecardView;
  isLoading: boolean;
  /** The suite a model's examples open on when its name is clicked. */
  suiteId: string;
  onShowExamples: (target: ExamplesTarget) => void;
}> = ({ models: rankedModels, section, view, isLoading, suiteId, onShowExamples }) => {
  const isEfficiency = view === 'efficiency';
  // In the efficiency view the score column ranks by the section's measurements, and so does the
  // row order, so lean, fast models come first; the quality tier stays for context.
  const efficiencyScores = useMemo(
    () => (isEfficiency ? getColumnWinRates(section.columns, rankedModels) : undefined),
    [isEfficiency, section.columns, rankedModels]
  );
  const models = useMemo(
    () =>
      efficiencyScores
        ? [...rankedModels].sort(
            (a, b) =>
              (efficiencyScores.get(b.modelId) ?? -1) - (efficiencyScores.get(a.modelId) ?? -1)
          )
        : rankedModels,
    [efficiencyScores, rankedModels]
  );
  const showCompletion = models.some((model) => getCompletion(model, section) !== null);
  const fixedColumns = useMemo(
    (): Array<EuiBasicTableColumn<LeaderboardModel>> => [
      {
        name: (
          <FixedHeight height={HEADER_HEIGHT}>
            <HeaderWithTip
              label={isEfficiency ? i18n.COLUMN_QUALITY_TIER : i18n.COLUMN_TIER}
              tip={i18n.COLUMN_TIER_TOOLTIP}
            />
          </FixedHeight>
        ),
        render: (model: LeaderboardModel) => (
          <FixedHeight height={ROW_HEIGHT}>
            <TierBadge model={model} />
          </FixedHeight>
        ),
      },
      {
        field: 'modelId',
        name: (
          <FixedHeight height={HEADER_HEIGHT}>
            <span>{i18n.COLUMN_MODEL}</span>
          </FixedHeight>
        ),
        render: (modelId: string, { runs, partialRuns, coverage }: LeaderboardModel) => (
          <FixedHeight height={ROW_HEIGHT}>
            <div css={{ minWidth: MODEL_COLUMN_MIN_WIDTH, whiteSpace: 'nowrap' }}>
              <div>
                <EuiButtonEmpty
                  size="s"
                  flush="both"
                  color="text"
                  onClick={() => onShowExamples({ modelId, suiteId, datasetId: section.datasetId })}
                  aria-label={i18n.getShowExamplesLabel(modelId)}
                  data-test-subj="evalsLeaderboardModelExamples"
                  css={{ blockSize: 'auto' }}
                >
                  <strong>{modelId}</strong>
                </EuiButtonEmpty>
              </div>
              <EuiToolTip content={i18n.getModelDetailsTooltip(partialRuns)}>
                <EuiText size="xs" color="subdued" tabIndex={0}>
                  {i18n.getModelDetails(runs, formatPercent(coverage))}
                </EuiText>
              </EuiToolTip>
            </div>
          </FixedHeight>
        ),
      },
      ...(showCompletion
        ? [
            {
              name: (
                <FixedHeight height={HEADER_HEIGHT} alignEnd>
                  <HeaderWithTip
                    label={i18n.COLUMN_COMPLETED}
                    tip={i18n.COLUMN_COMPLETED_TOOLTIP}
                  />
                </FixedHeight>
              ),
              align: 'right' as const,
              render: (model: LeaderboardModel) => (
                <FixedHeight height={ROW_HEIGHT} alignEnd>
                  <CompletionCell completion={getCompletion(model, section)} />
                </FixedHeight>
              ),
            },
          ]
        : []),
      {
        name: (
          <FixedHeight height={HEADER_HEIGHT} alignEnd>
            {efficiencyScores ? (
              <HeaderWithTip label={i18n.COLUMN_EFFICIENCY} tip={i18n.COLUMN_EFFICIENCY_TOOLTIP} />
            ) : (
              <HeaderWithTip label={i18n.COLUMN_OVERALL} tip={i18n.COLUMN_OVERALL_TOOLTIP} />
            )}
          </FixedHeight>
        ),
        align: 'right',
        render: (model: LeaderboardModel) => (
          <FixedHeight height={ROW_HEIGHT} alignEnd>
            {efficiencyScores ? (
              <strong>{formatPercent(efficiencyScores.get(model.modelId))}</strong>
            ) : (
              <OverallCell model={model} />
            )}
          </FixedHeight>
        ),
      },
    ],
    [showCompletion, section, isEfficiency, efficiencyScores, suiteId, onShowExamples]
  );

  const scoreColumns = useMemo(
    (): Array<EuiBasicTableColumn<LeaderboardModel>> => [
      {
        field: 'modelId',
        width: '1px',
        name: (
          <EuiScreenReaderOnly>
            <span>{i18n.COLUMN_MODEL}</span>
          </EuiScreenReaderOnly>
        ),
        render: (modelId: string) => (
          <EuiScreenReaderOnly>
            <span>{modelId}</span>
          </EuiScreenReaderOnly>
        ),
      },
      ...section.columns.map((column): EuiBasicTableColumn<LeaderboardModel> => ({
        name: (
          <FixedHeight height={HEADER_HEIGHT} alignEnd>
            <HeaderWithTip label={column.label} tip={getColumnTooltip(column)} />
          </FixedHeight>
        ),
        align: 'right',
        render: (model: LeaderboardModel) => (
          <FixedHeight height={ROW_HEIGHT} alignEnd>
            <ScoreCell
              column={column}
              models={models}
              model={model}
              onShowExamples={() =>
                onShowExamples({
                  modelId: model.modelId,
                  suiteId: column.suiteId,
                  evaluatorName: column.kind === 'suite' ? undefined : column.label,
                  datasetId: column.datasetId,
                })
              }
            />
          </FixedHeight>
        ),
      })),
    ],
    [section, models, onShowExamples]
  );

  return (
    <EuiFlexGroup gutterSize="none" responsive={false} alignItems="flexStart">
      <EuiFlexItem grow={false}>
        <EuiBasicTable
          tableCaption={i18n.SCORECARD_MODELS_CAPTION}
          items={models}
          itemId="modelId"
          rowHeader="modelId"
          columns={fixedColumns}
          loading={isLoading}
          tableLayout="auto"
          responsiveBreakpoint={false}
        />
      </EuiFlexItem>
      <EuiFlexItem css={{ minWidth: 0, overflowX: 'auto' }}>
        <EuiBasicTable
          tableCaption={section.title ?? i18n.SCORECARD_CAPTION}
          items={models}
          itemId="modelId"
          rowHeader="modelId"
          columns={scoreColumns}
          loading={isLoading}
          tableLayout="auto"
          responsiveBreakpoint={false}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * A one-line button summarising the pinned datasets, truncated with an ellipsis, that opens
 * the picker in a popover where the selection can wrap freely.
 */
const ShowFirstPicker: React.FC<{
  options: Array<EuiComboBoxOptionOption<string>>;
  selected: string[];
  onChange: (datasetIds: string[]) => void;
}> = ({ options, selected, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const titleId = useGeneratedHtmlId();
  const selectedOptions = selected.flatMap((datasetId) => {
    const option = options.find(({ value }) => value === datasetId);
    return option ? [option] : [];
  });
  const summary =
    selectedOptions.length > 0
      ? selectedOptions.map(({ label }) => label).join(', ')
      : i18n.SHOW_FIRST_NONE;

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      aria-labelledby={titleId}
      button={
        <EuiButton
          size="s"
          color="text"
          iconType="chevronSingleDown"
          iconSide="right"
          onClick={() => setIsOpen((open) => !open)}
          css={{ width: SHOW_FIRST_BUTTON_WIDTH }}
          contentProps={{ css: { justifyContent: 'space-between' } }}
          textProps={{
            css: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }}
          title={summary}
          data-test-subj="evalsLeaderboardShowFirst"
        >
          {i18n.getShowFirstSummary(summary)}
        </EuiButton>
      }
    >
      <EuiPopoverTitle id={titleId}>{i18n.SHOW_FIRST_LABEL}</EuiPopoverTitle>
      <div css={{ width: SHOW_FIRST_POPOVER_WIDTH }}>
        <EuiComboBox
          fullWidth
          aria-labelledby={titleId}
          placeholder={i18n.SHOW_FIRST_PLACEHOLDER}
          options={options}
          selectedOptions={selectedOptions}
          onChange={(picked) => onChange(picked.flatMap(({ value }) => (value ? [value] : [])))}
          data-test-subj="evalsLeaderboardShowFirstPicker"
        />
      </div>
    </EuiPopover>
  );
};

const VIEW_OPTIONS: Array<{ id: ScorecardView; label: string }> = [
  { id: 'quality', label: i18n.VIEW_QUALITY },
  { id: 'efficiency', label: i18n.VIEW_EFFICIENCY },
];

const LegendSwatch: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
    <EuiFlexItem grow={false}>
      <span
        aria-hidden
        css={{
          display: 'inline-block',
          width: 32,
          height: 12,
          borderRadius: 2,
          background: `linear-gradient(to right, ${transparentize(
            color,
            MIN_CELL_ALPHA
          )}, ${transparentize(color, MAX_CELL_ALPHA)})`,
        }}
      />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap' }}>
        {label}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const CellLegend: React.FC = () => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
      <EuiFlexItem grow={false}>
        <LegendSwatch color={euiTheme.colors.success} label={i18n.LEGEND_ALL_EXAMPLES} />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <LegendSwatch color={euiTheme.colors.warning} label={i18n.LEGEND_MISSING_EXAMPLES} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/** The quality-vs-cost chart for a section, when at least two ranked models have a cost. */
const SectionCostChart: React.FC<{
  models: LeaderboardModel[];
  section: ScorecardSection;
  suiteId: string;
}> = ({ models, section, suiteId }) => {
  const points = useMemo(
    () => getCostQualityPoints(models, section.columns, suiteId),
    [models, section.columns, suiteId]
  );
  if (points.length < 2) {
    return null;
  }
  return (
    <>
      <CostQualityChart points={points} />
      <EuiSpacer size="l" />
    </>
  );
};

const getLegend = (breakdown: string, view: ScorecardView): string => {
  if (breakdown === BY_SUITE) {
    return i18n.SCORECARD_LEGEND_SUITES;
  }
  return view === 'quality' ? i18n.SCORECARD_LEGEND : i18n.SCORECARD_LEGEND_EFFICIENCY;
};

export const LeaderboardScorecard: React.FC<{
  models: LeaderboardModel[];
  evaluators: LeaderboardEvaluator[];
  slices: LeaderboardSlice[];
  suites: string[];
  breakdown: string;
  onBreakdownChange: (breakdown: string) => void;
  isLoading: boolean;
  onShowExamples: (target: ExamplesTarget) => void;
}> = ({
  models,
  evaluators,
  slices,
  suites,
  breakdown,
  onBreakdownChange,
  isLoading,
  onShowExamples,
}) => {
  const [view, setView] = useState<ScorecardView>('quality');
  const [groupByDataset = false, setGroupByDataset] = useLocalStorage<boolean>(
    GROUP_BY_DATASET_STORAGE_KEY,
    false
  );
  const [pinnedBySuite = {}, setPinnedBySuite] = useLocalStorage<Record<string, string[]>>(
    PINNED_DATASETS_STORAGE_KEY,
    {}
  );
  const isSuiteBreakdown = breakdown !== BY_SUITE;
  // Clicking a model in the combined view opens on a suite that counts towards its score.
  const defaultSuite =
    suites.find((suiteId) => slices.some((slice) => slice.suiteId === suiteId && slice.ranked)) ??
    suites[0] ??
    breakdown;
  const isGrouped = isSuiteBreakdown && groupByDataset;
  const datasetOrder = useMemo(() => pinnedBySuite[breakdown] ?? [], [pinnedBySuite, breakdown]);
  const datasetOptions = useMemo(() => {
    const names = new Map<string, string>();
    for (const { suiteId, datasetId, datasetName } of slices) {
      if (suiteId === breakdown) {
        names.set(datasetId, datasetName);
      }
    }
    return [...names]
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([value, label]): EuiComboBoxOptionOption<string> => ({ label, value }));
  }, [slices, breakdown]);
  const sections = useMemo(
    () =>
      buildScorecardSections({
        breakdown,
        evaluators,
        slices,
        view: isSuiteBreakdown ? view : 'quality',
        groupByDataset: isGrouped,
        datasetOrder,
      }),
    [breakdown, evaluators, slices, isSuiteBreakdown, view, isGrouped, datasetOrder]
  );

  return (
    <>
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
        {isSuiteBreakdown && (
          <EuiFlexItem grow={false}>
            <EuiButtonGroup
              legend={i18n.VIEW_LEGEND}
              buttonSize="compressed"
              options={VIEW_OPTIONS}
              idSelected={view}
              onChange={(id) => setView(id as ScorecardView)}
              data-test-subj="evalsLeaderboardView"
            />
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiIconTip type="info" color="subdued" content={getLegend(breakdown, view)} />
        </EuiFlexItem>
        {suites.length > 1 && (
          <EuiFlexItem grow={false}>
            <EuiSelect
              compressed
              prepend={i18n.BREAKDOWN_LABEL}
              aria-label={i18n.BREAKDOWN_LABEL}
              options={[
                { value: BY_SUITE, text: i18n.BREAKDOWN_BY_SUITE },
                ...suites.map((suiteId) => ({
                  value: suiteId,
                  text: i18n.getBreakdownBySuiteEvaluators(suiteId),
                })),
              ]}
              value={breakdown}
              onChange={(event) => onBreakdownChange(event.target.value)}
              data-test-subj="evalsLeaderboardBreakdown"
            />
          </EuiFlexItem>
        )}
        {isSuiteBreakdown && (
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              label={i18n.GROUP_BY_DATASET_LABEL}
              checked={groupByDataset}
              onChange={(event) => setGroupByDataset(event.target.checked)}
              data-test-subj="evalsLeaderboardGroupByDataset"
            />
          </EuiFlexItem>
        )}
        {isGrouped && (
          <EuiFlexItem grow={false}>
            <ShowFirstPicker
              options={datasetOptions}
              selected={datasetOrder}
              onChange={(datasetIds) =>
                setPinnedBySuite({ ...pinnedBySuite, [breakdown]: datasetIds })
              }
            />
          </EuiFlexItem>
        )}
        {isSuiteBreakdown && anyMissingExamples(sections, models) && (
          <EuiFlexItem grow={false} css={{ marginLeft: 'auto' }}>
            <CellLegend />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {sections.length === 0 && (
        <EuiText size="s" color="subdued" data-test-subj="evalsLeaderboardNoColumns">
          <p>
            {isSuiteBreakdown && view === 'efficiency'
              ? i18n.NO_EFFICIENCY_COLUMNS
              : i18n.NO_QUALITY_COLUMNS}
          </p>
        </EuiText>
      )}
      {sections.map((section, index) => (
        <React.Fragment key={section.key}>
          {index > 0 && <EuiSpacer size="l" />}
          <EuiPanel hasBorder paddingSize="l" data-test-subj="evalsLeaderboardSection">
            {section.title && (
              <>
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <EuiTitle size="s">
                      <h3>{section.title}</h3>
                    </EuiTitle>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="hollow">
                      {i18n.getEvaluatorCount(section.columns.length)}
                    </EuiBadge>
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiSpacer size="m" />
              </>
            )}
            {isSuiteBreakdown && view === 'efficiency' && (
              <SectionCostChart models={models} section={section} suiteId={breakdown} />
            )}
            <ScoreTable
              models={models}
              section={section}
              view={isSuiteBreakdown ? view : 'quality'}
              isLoading={isLoading}
              suiteId={isSuiteBreakdown ? breakdown : defaultSuite}
              onShowExamples={onShowExamples}
            />
          </EuiPanel>
        </React.Fragment>
      ))}
    </>
  );
};
