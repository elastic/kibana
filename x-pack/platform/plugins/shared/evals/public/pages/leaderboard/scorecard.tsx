/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  transparentize,
  useEuiTheme,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import type { LeaderboardEvaluator, LeaderboardModel, LeaderboardSlice } from '@kbn/evals-common';
import {
  BY_SUITE,
  buildScorecardColumns,
  formatPercent,
  getCellIntensity,
  type ScorecardColumn,
} from './leaderboard_helpers';
import * as i18n from './translations';

const MODEL_COLUMN_MIN_WIDTH = 240;
const SCORE_CELL_MIN_WIDTH = 72;
const MIN_CELL_ALPHA = 0.06;
const MAX_CELL_ALPHA = 0.45;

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
  switch (column.kind) {
    case 'suite':
      return i18n.getSuiteColumnTooltip(column.suiteId);
    case 'dataset_evaluator':
      return i18n.getDatasetEvaluatorTooltip(column.label, column.datasetName ?? '', lowerIsBetter);
    case 'evaluator':
      return i18n.getEvaluatorTooltip(column.label, column.datasets ?? 1, lowerIsBetter);
  }
};

/** With dataset grouping, a heading row names the dataset on the first column of each group. */
const BreakdownHeader: React.FC<{ column: ScorecardColumn; showGroupRow: boolean }> = ({
  column,
  showGroupRow,
}) => (
  <div>
    {showGroupRow && (
      <EuiText size="xs" color="subdued" css={{ whiteSpace: 'nowrap', minHeight: '1.5em' }}>
        {column.group ?? '\u00a0'}
      </EuiText>
    )}
    <HeaderWithTip label={column.label} tip={getColumnTooltip(column)} />
  </div>
);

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
    <EuiBadge color={model.tier === 1 ? 'success' : 'hollow'}>
      {i18n.getTierBadge(model.tier)}
    </EuiBadge>
  );
};

const ScoreCell: React.FC<{
  column: ScorecardColumn;
  models: LeaderboardModel[];
  model: LeaderboardModel;
}> = ({ column, models, model }) => {
  const { euiTheme } = useEuiTheme();
  const { value, examples } = column.value(model);
  const intensity = getCellIntensity(column, models, model);
  const text = (
    <span tabIndex={examples === undefined ? undefined : 0}>
      {model.status === 'provisional' ? (
        <EuiText size="s" color="subdued" component="span">
          {formatPercent(value)}
        </EuiText>
      ) : (
        formatPercent(value)
      )}
    </span>
  );
  return (
    <div
      css={{
        width: '100%',
        minWidth: SCORE_CELL_MIN_WIDTH,
        textAlign: 'right',
        padding: `${euiTheme.size.xs} ${euiTheme.size.s}`,
        borderRadius: euiTheme.border.radius.small,
        backgroundColor:
          intensity === undefined
            ? undefined
            : transparentize(
                euiTheme.colors.success,
                MIN_CELL_ALPHA + intensity * (MAX_CELL_ALPHA - MIN_CELL_ALPHA)
              ),
      }}
    >
      {examples === undefined ? (
        text
      ) : (
        <EuiToolTip content={i18n.getCellTooltip(examples)}>{text}</EuiToolTip>
      )}
    </div>
  );
};

export const LeaderboardScorecard: React.FC<{
  models: LeaderboardModel[];
  evaluators: LeaderboardEvaluator[];
  slices: LeaderboardSlice[];
  suites: string[];
  breakdown: string;
  onBreakdownChange: (breakdown: string) => void;
  isLoading: boolean;
}> = ({ models, evaluators, slices, suites, breakdown, onBreakdownChange, isLoading }) => {
  const [groupByDataset, setGroupByDataset] = useState(false);
  const canGroupByDataset = breakdown !== BY_SUITE;
  const breakdownColumns = useMemo(
    () => buildScorecardColumns(breakdown, evaluators, slices, canGroupByDataset && groupByDataset),
    [breakdown, evaluators, slices, canGroupByDataset, groupByDataset]
  );

  const columns = useMemo(
    (): Array<EuiBasicTableColumn<LeaderboardModel>> => [
      {
        name: <HeaderWithTip label={i18n.COLUMN_TIER} tip={i18n.COLUMN_TIER_TOOLTIP} />,
        width: '140px',
        render: (model: LeaderboardModel) => <TierBadge model={model} />,
      },
      {
        field: 'modelId',
        name: i18n.COLUMN_MODEL,
        width: '260px',
        render: (modelId: string, { runs, partialRuns, coverage }: LeaderboardModel) => (
          <div css={{ minWidth: MODEL_COLUMN_MIN_WIDTH, whiteSpace: 'nowrap' }}>
            <div>{modelId}</div>
            <EuiToolTip content={i18n.getModelDetailsTooltip(partialRuns)}>
              <EuiText size="xs" color="subdued" tabIndex={0}>
                {i18n.getModelDetails(runs, formatPercent(coverage))}
              </EuiText>
            </EuiToolTip>
          </div>
        ),
      },
      {
        name: <HeaderWithTip label={i18n.COLUMN_OVERALL} tip={i18n.COLUMN_OVERALL_TOOLTIP} />,
        align: 'right',
        width: '110px',
        render: ({ score }: LeaderboardModel) => <strong>{formatPercent(score)}</strong>,
      },
      ...breakdownColumns.map((column): EuiBasicTableColumn<LeaderboardModel> => ({
        name: (
          <BreakdownHeader column={column} showGroupRow={canGroupByDataset && groupByDataset} />
        ),
        align: 'right',
        width: '140px',
        render: (model: LeaderboardModel) => (
          <ScoreCell column={column} models={models} model={model} />
        ),
      })),
    ],
    [breakdownColumns, canGroupByDataset, groupByDataset, models]
  );

  return (
    <>
      <EuiFlexGroup gutterSize="l" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow>
          <EuiText size="s" color="subdued">
            {breakdown === BY_SUITE ? i18n.SCORECARD_LEGEND_SUITES : i18n.SCORECARD_LEGEND}
          </EuiText>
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
        {canGroupByDataset && (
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
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <div css={{ overflowX: 'auto' }}>
        <EuiBasicTable
          tableCaption={i18n.SCORECARD_CAPTION}
          items={models}
          itemId="modelId"
          columns={columns}
          loading={isLoading}
          tableLayout="auto"
          data-test-subj="evalsLeaderboardTable"
        />
      </div>
    </>
  );
};
