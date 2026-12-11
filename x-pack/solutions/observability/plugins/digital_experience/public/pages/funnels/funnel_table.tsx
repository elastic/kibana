/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBasicTable, type EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { FunnelStepStats } from '../../../common/funnel';
import { useFormatters } from '../../hooks/use_formatters';
import { formatSessionDuration } from '../../utils/format_session_duration';

/** The funnel as a table: the sessions, conversion, drop-off and time between steps. */
export function FunnelTable({
  steps,
  isLoading,
}: {
  steps: FunnelStepStats[];
  isLoading: boolean;
}) {
  const { formatNumber, formatPercent } = useFormatters();
  const columns: Array<EuiBasicTableColumn<FunnelStepStats>> = [
    {
      name: i18n.translate('xpack.digitalExperience.funnels.table.step', { defaultMessage: 'Step' }),
      render: ({ label }: FunnelStepStats) => label,
    },
    {
      field: 'sessions',
      name: i18n.translate('xpack.digitalExperience.funnels.table.sessions', {
        defaultMessage: 'Sessions',
      }),
      align: 'right',
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'conversionFromStart',
      name: i18n.translate('xpack.digitalExperience.funnels.table.fromStart', {
        defaultMessage: 'Of the first step',
      }),
      align: 'right',
      render: (share: number) => formatPercent(share),
    },
    {
      field: 'conversionFromPrevious',
      name: i18n.translate('xpack.digitalExperience.funnels.table.conversion', {
        defaultMessage: 'Step conversion',
      }),
      align: 'right',
      render: (share: number, step: FunnelStepStats) =>
        step === steps[0] ? '–' : formatPercent(share),
    },
    {
      name: i18n.translate('xpack.digitalExperience.funnels.table.dropOff', {
        defaultMessage: 'Drop-off',
      }),
      align: 'right',
      render: ({ dropOff, conversionFromPrevious }: FunnelStepStats) =>
        dropOff === 0 && conversionFromPrevious === 1
          ? '–'
          : `${formatNumber(dropOff)} • ${formatPercent(1 - conversionFromPrevious)}`,
    },
    {
      field: 'medianMsFromPrevious',
      name: i18n.translate('xpack.digitalExperience.funnels.table.medianTime', {
        defaultMessage: 'Median time from the previous step',
      }),
      align: 'right',
      render: (milliseconds: number | null) =>
        milliseconds === null ? '–' : formatSessionDuration(milliseconds),
    },
  ];

  return (
    <EuiBasicTable<FunnelStepStats>
      tableCaption={i18n.translate('xpack.digitalExperience.funnels.table.caption', {
        defaultMessage: 'Funnel steps',
      })}
      items={steps}
      columns={columns}
      loading={isLoading}
      data-test-subj="digitalExperienceFunnelTable"
    />
  );
}
