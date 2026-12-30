/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFilterButton,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiToolTip,
  type EuiBadgeProps,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DocSimulationStatus } from '@kbn/streams-schema';
import React from 'react';
import { RECORD_STATUSES } from '../../../services/unit_preview/simulate_results';
import { RECORD_STATUS_DISPLAY } from './record_status_badge';

const allLabel = i18n.translate('xpack.streams.processingFlyout.preview.statusFilter.all', {
  defaultMessage: 'All',
});
const allTooltip = i18n.translate(
  'xpack.streams.processingFlyout.preview.statusFilter.allTooltip',
  { defaultMessage: 'Every sampled record, whatever the processors did to it.' }
);

// The count is a badge of our own in the colour the status has in the table. The count badge
// of `EuiFilterButton` has no colour for a warning or an error.
function Counted({
  label,
  count,
  color,
  isDisabled,
}: {
  label: string;
  count: number;
  color: EuiBadgeProps['color'];
  isDisabled?: boolean;
}) {
  return (
    <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false} component="span">
      <span>{label}</span>
      <EuiBadge color={color} isDisabled={isDisabled}>
        {count}
      </EuiBadge>
    </EuiFlexGroup>
  );
}

/**
 * The buttons above the table of simulated records that show the records of one status, each
 * with how many records have it. A status no record has cannot be selected.
 */
export function RecordStatusFilter({
  counts,
  total,
  selected,
  onChange,
}: {
  counts: Record<DocSimulationStatus, number>;
  /** How many records there are, with those that have no status. */
  total: number;
  /** The status whose records are shown. `undefined` shows all records. */
  selected: DocSimulationStatus | undefined;
  onChange: (status: DocSimulationStatus | undefined) => void;
}) {
  return (
    <EuiFilterGroup
      compressed
      aria-label={i18n.translate('xpack.streams.processingFlyout.preview.statusFilter.label', {
        defaultMessage: 'Show the sampled records by what the processors did to them',
      })}
      data-test-subj="streamsRecordStatusFilter"
    >
      <EuiToolTip content={allTooltip}>
        <EuiFilterButton
          isToggle
          isSelected={selected === undefined}
          hasActiveFilters={selected === undefined}
          onClick={() => onChange(undefined)}
          data-test-subj="streamsRecordStatusFilter-all"
        >
          <Counted label={allLabel} count={total} color="hollow" />
        </EuiFilterButton>
      </EuiToolTip>
      {RECORD_STATUSES.map((status) => {
        const { label, tooltip, color } = RECORD_STATUS_DISPLAY[status];
        const count = counts[status];
        const isSelected = selected === status;
        return (
          <EuiToolTip key={status} content={tooltip}>
            <EuiFilterButton
              isToggle
              isSelected={isSelected}
              hasActiveFilters={isSelected}
              isDisabled={count === 0 && !isSelected}
              onClick={() => onChange(isSelected ? undefined : status)}
              data-test-subj={`streamsRecordStatusFilter-${status}`}
            >
              <Counted label={label} count={count} color={color} isDisabled={count === 0} />
            </EuiFilterButton>
          </EuiToolTip>
        );
      })}
    </EuiFilterGroup>
  );
}
