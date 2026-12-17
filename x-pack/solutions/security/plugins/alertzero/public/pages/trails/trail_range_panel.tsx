/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiStat,
  EuiText,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { TRAIL_RANGES } from '@kbn/alertzero-common';
import type { TrailRange, TrailSummary } from '@kbn/alertzero-common';
import { useTrailSummary } from '../../hooks/use_trails_api';
import {
  LIST_NOT_AVAILABLE,
  RANGE_LEGEND,
  RANGE_OPTION_LABELS,
  SUMMARY_ERROR_BODY,
  SUMMARY_ERROR_TITLE,
  SUMMARY_TILE_LABELS,
  SUMMARY_UNIT_ALERTS,
  SUMMARY_UNIT_PROPOSALS,
} from './translations';

interface TrailRangePanelProps {
  range: TrailRange;
  onRangeChange: (range: TrailRange) => void;
}

type SummaryTileId = keyof typeof SUMMARY_TILE_LABELS;

interface SummaryTile {
  id: SummaryTileId;
  unit: string;
  getValue: (summary: TrailSummary) => number;
}

// Four tiles count alerts; the last counts proposals, which is why each one names its unit.
const SUMMARY_TILES: readonly SummaryTile[] = [
  { id: 'truePositive', unit: SUMMARY_UNIT_ALERTS, getValue: ({ truePositive }) => truePositive },
  {
    id: 'falsePositive',
    unit: SUMMARY_UNIT_ALERTS,
    getValue: ({ falsePositive }) => falsePositive,
  },
  {
    id: 'inconclusive',
    unit: SUMMARY_UNIT_ALERTS,
    getValue: ({ inconclusive }) => inconclusive,
  },
  { id: 'failed', unit: SUMMARY_UNIT_ALERTS, getValue: ({ failed }) => failed },
  {
    id: 'pendingProposals',
    unit: SUMMARY_UNIT_PROPOSALS,
    getValue: ({ pendingProposals }) => pendingProposals,
  },
];

const RANGE_OPTIONS = TRAIL_RANGES.map((id) => ({
  id,
  label: RANGE_OPTION_LABELS[id],
  'data-test-subj': `trailRange-${id}`,
}));

const isTrailRange = (id: string): id is TrailRange => TRAIL_RANGES.some((range) => range === id);

/** The range selector and the outcome tiles for that range. */
export const TrailRangePanel: React.FC<TrailRangePanelProps> = ({ range, onRangeChange }) => {
  const { data: summary, isLoading, error } = useTrailSummary(range);

  return (
    <EuiPanel hasBorder paddingSize="l" data-test-subj="trailRangePanel">
      <EuiFlexGroup direction="column" gutterSize="l">
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend={RANGE_LEGEND}
            type="single"
            buttonSize="s"
            options={RANGE_OPTIONS}
            idSelected={range}
            onChange={(id) => {
              if (isTrailRange(id)) onRangeChange(id);
            }}
            data-test-subj="trailRangeSelector"
          />
        </EuiFlexItem>
        {error ? (
          <EuiFlexItem grow={false}>
            <KbnDangerCallout
              announceOnMount
              size="s"
              title={SUMMARY_ERROR_TITLE}
              data-test-subj="trailSummaryError"
            >
              {SUMMARY_ERROR_BODY}
            </KbnDangerCallout>
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="l" wrap responsive>
            {SUMMARY_TILES.map(({ id, unit, getValue }) => (
              <EuiFlexItem key={id} data-test-subj={`trailSummaryTile-${id}`}>
                <EuiStat
                  title={summary ? getValue(summary) : LIST_NOT_AVAILABLE}
                  description={SUMMARY_TILE_LABELS[id]}
                  isLoading={isLoading}
                  titleSize="m"
                  reverse
                />
                <EuiText size="xs" color="subdued">
                  {unit}
                </EuiText>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};
