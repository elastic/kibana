/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiBadge, EuiBasicTable, EuiIconTip, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import moment from 'moment';
import React from 'react';
import { SLI_INDEX_ROUNDING_LABELS } from './sli_index_rounding_labels';

type Schedule = GetSLOGlobalSettingsResponse['sliIndexRounding']['schedule'];
type Segment = NonNullable<Schedule>[number];
type SegmentStatus = 'scheduled' | 'inEffect' | 'past';

interface SegmentRow extends Segment {
  status: SegmentStatus;
}

interface Props {
  schedule: Schedule;
}

const toRows = (schedule: NonNullable<Schedule>, now: number): SegmentRow[] => {
  const isStarted = ({ from }: Segment) => from === null || moment(from).valueOf() <= now;
  const inEffectIndex = schedule.findLastIndex(isStarted);

  return schedule.map((segment, index) => ({
    ...segment,
    status: !isStarted(segment) ? 'scheduled' : index === inEffectIndex ? 'inEffect' : 'past',
  }));
};

const STATUS_BADGES: Readonly<
  Record<Exclude<SegmentStatus, 'past'>, { color: string; label: string; testSubj?: string }>
> = {
  scheduled: {
    color: 'primary',
    label: i18n.translate('xpack.slo.globalSettings.roundingSchedule.scheduled', {
      defaultMessage: 'Scheduled',
    }),
    testSubj: 'sloSliRoundingSegmentScheduled',
  },
  inEffect: {
    color: 'success',
    label: i18n.translate('xpack.slo.globalSettings.roundingSchedule.inEffect', {
      defaultMessage: 'In effect',
    }),
  },
};

const columns: Array<EuiBasicTableColumn<SegmentRow>> = [
  {
    field: 'from',
    name: i18n.translate('xpack.slo.globalSettings.roundingSchedule.startColumn', {
      defaultMessage: 'Start',
    }),
    render: (from: SegmentRow['from']) =>
      from === null
        ? i18n.translate('xpack.slo.globalSettings.roundingSchedule.sinceTheBeginning', {
            defaultMessage: 'Since the beginning',
          })
        : i18n.translate('xpack.slo.globalSettings.roundingSchedule.utcDate', {
            defaultMessage: '{date} (UTC)',
            values: { date: moment.utc(from).format('LL') },
          }),
  },
  {
    field: 'rounding',
    name: i18n.translate('xpack.slo.globalSettings.roundingSchedule.roundingColumn', {
      defaultMessage: 'Rounding',
    }),
    render: (rounding: SegmentRow['rounding']) =>
      rounding === 'legacy' ? (
        <>
          {i18n.translate('xpack.slo.globalSettings.roundingSchedule.legacy', {
            defaultMessage: 'Previous rounding of each version',
          })}{' '}
          <EuiIconTip
            type="info"
            content={i18n.translate('xpack.slo.globalSettings.roundingSchedule.legacyTooltip', {
              defaultMessage:
                'Monthly before SLI index version 3.6, daily for 3.6, monthly after 3.6.',
            })}
          />
        </>
      ) : (
        SLI_INDEX_ROUNDING_LABELS[rounding]
      ),
  },
  {
    field: 'status',
    name: i18n.translate('xpack.slo.globalSettings.roundingSchedule.statusColumn', {
      defaultMessage: 'Status',
    }),
    render: (status: SegmentStatus) => {
      if (status === 'past') {
        return null;
      }
      const { color, label, testSubj } = STATUS_BADGES[status];
      return (
        <EuiBadge color={color} data-test-subj={testSubj}>
          {label}
        </EuiBadge>
      );
    },
  },
];

export function SliRoundingScheduleTable({ schedule }: Props) {
  if (schedule === null) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="sloSliRoundingScheduleEmpty">
        <p>
          {i18n.translate('xpack.slo.globalSettings.roundingSchedule.empty', {
            defaultMessage:
              'The rounding schedule has not been created yet. The SLO resource installer creates it.',
          })}
        </p>
      </EuiText>
    );
  }

  return (
    <EuiBasicTable<SegmentRow>
      data-test-subj="sloSliRoundingScheduleTable"
      tableCaption={i18n.translate('xpack.slo.globalSettings.roundingSchedule.caption', {
        defaultMessage: 'SLI index rounding schedule',
      })}
      items={toRows(schedule, Date.now())}
      columns={columns}
    />
  );
}
