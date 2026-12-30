/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiToolTip, type EuiBadgeProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DocSimulationStatus, SampleDocument } from '@kbn/streams-schema';
import React from 'react';
import { RECORD_STATUS_COLUMN } from '../../../services/unit_preview/simulate_results';

interface StatusDisplay {
  label: string;
  color: EuiBadgeProps['color'];
  tooltip: string;
}

/** How each status is named and explained, in the table and in the filter above it. */
export const RECORD_STATUS_DISPLAY: Record<DocSimulationStatus, StatusDisplay> = {
  parsed: {
    label: i18n.translate('xpack.streams.processingFlyout.preview.status.parsed', {
      defaultMessage: 'Parsed',
    }),
    color: 'success',
    tooltip: i18n.translate('xpack.streams.processingFlyout.preview.status.parsedTooltip', {
      defaultMessage: 'Every processor that applies to the record ran without an error.',
    }),
  },
  partially_parsed: {
    label: i18n.translate('xpack.streams.processingFlyout.preview.status.partiallyParsed', {
      defaultMessage: 'Partially',
    }),
    color: 'warning',
    tooltip: i18n.translate(
      'xpack.streams.processingFlyout.preview.status.partiallyParsedTooltip',
      { defaultMessage: 'Some processors ran without an error, and at least one failed.' }
    ),
  },
  skipped: {
    label: i18n.translate('xpack.streams.processingFlyout.preview.status.skipped', {
      defaultMessage: 'Skipped',
    }),
    color: 'hollow',
    tooltip: i18n.translate('xpack.streams.processingFlyout.preview.status.skippedTooltip', {
      defaultMessage: 'The condition of no processor matched the record.',
    }),
  },
  failed: {
    label: i18n.translate('xpack.streams.processingFlyout.preview.status.failed', {
      defaultMessage: 'Failed',
    }),
    color: 'danger',
    tooltip: i18n.translate('xpack.streams.processingFlyout.preview.status.failedTooltip', {
      defaultMessage: 'A processor failed on the record, and none ran without an error.',
    }),
  },
  dropped: {
    label: i18n.translate('xpack.streams.processingFlyout.preview.status.dropped', {
      defaultMessage: 'Dropped',
    }),
    color: 'default',
    tooltip: i18n.translate('xpack.streams.processingFlyout.preview.status.droppedTooltip', {
      defaultMessage: 'A processor dropped the record. Its values are shown as they were sampled.',
    }),
  },
};

const isStatus = (value: unknown): value is DocSimulationStatus =>
  typeof value === 'string' && Object.hasOwn(RECORD_STATUS_DISPLAY, value);

/** The status of a simulated record, as the processing tab names it. */
export function RecordStatusBadge({ status }: { status: DocSimulationStatus }) {
  const { label, color, tooltip } = RECORD_STATUS_DISPLAY[status];
  return (
    <EuiToolTip content={tooltip}>
      <EuiBadge
        color={color}
        tabIndex={0}
        data-test-subj={`streamsSimulatePreviewStatus-${status}`}
      >
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
}

/**
 * The cell of the status column of the preview table. Every other cell, and a record without a
 * status, is left to the table.
 */
export const renderRecordStatusCell = (
  row: SampleDocument,
  columnId: string
): React.ReactNode | undefined => {
  const status = columnId === RECORD_STATUS_COLUMN ? row[columnId] : undefined;
  return isStatus(status) ? <RecordStatusBadge status={status} /> : undefined;
};
