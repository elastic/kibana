/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiInMemoryTable, EuiPanel, EuiTextColor, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  DEVICE_ANR_RATE_THRESHOLD,
  MIN_DAY_USERS,
  MIN_RANGE_USERS,
  TOP_DEVICE_MODELS,
} from '../../../../../common/mobile/freezes';
import type { MobileDeviceAnrRate } from '../../../../../common/types/mobile';
import type { Formatters } from '../../../../hooks/use_formatters';
import { useFormatters } from '../../../../hooks/use_formatters';
import { NOT_ENOUGH_DATA_LABEL } from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { PanelHeader } from '../chart_panel';
import { DEVICE_ANR_RATE_DESCRIPTION } from './freeze_rate_labels';

const PAGE_SIZE = 5;

const TITLE = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.title', {
  defaultMessage: 'ANR rate by Android device',
});

const DESCRIPTION = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.description', {
  defaultMessage:
    "The {count} Android device models with the most users in the time range, so a model with few users isn't listed, however high its ANR rate. Sort by ANR rate to find the worst of them.",
  values: { count: TOP_DEVICE_MODELS },
});

const MODEL_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.model', {
  defaultMessage: 'Device model',
});

const USERS_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.users', {
  defaultMessage: 'Users',
});

const USERS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.deviceAnrTable.usersDescription',
  {
    defaultMessage:
      "The device model's average daily Android users over the days wholly in the time range with at least {minDayUsers} of its users, the days its ANR rate averages, or over all of them without one; its users over the whole range when it's shorter than two days.",
    values: { minDayUsers: MIN_DAY_USERS },
  }
);

const RATE_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.rate', {
  defaultMessage: 'ANR rate',
});

const NOT_ENOUGH_USERS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.deviceAnrTable.notEnoughUsers',
  {
    defaultMessage:
      'A device model needs a day wholly in the time range with at least {minDayUsers} of its users to show an ANR rate, or {minUsers} users in a time range shorter than two days.',
    values: { minDayUsers: MIN_DAY_USERS, minUsers: MIN_RANGE_USERS },
  }
);

const ABOVE_THRESHOLD_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.deviceAnrTable.aboveThreshold',
  { defaultMessage: "Above Google Play's bad behavior threshold for a single phone model." }
);

const columns = ({
  formatNumber,
  formatPrecisePercent,
}: Formatters): Array<EuiBasicTableColumn<MobileDeviceAnrRate>> => [
  { field: 'model', name: MODEL_COLUMN, 'data-test-subj': 'digitalExperienceMobileDeviceModel' },
  {
    field: 'users',
    name: USERS_COLUMN,
    nameTooltip: { content: USERS_DESCRIPTION },
    ...metricColumnPreset<MobileDeviceAnrRate>(),
    sortable: true,
    render: (users: number) => formatNumber(users),
  },
  {
    field: 'rate',
    name: RATE_COLUMN,
    nameTooltip: { content: DEVICE_ANR_RATE_DESCRIPTION },
    ...metricColumnPreset<MobileDeviceAnrRate>(),
    // Below any rate, so the models without one end up last when sorted by the highest rates
    sortable: ({ rate }: MobileDeviceAnrRate) => rate ?? -1,
    'data-test-subj': 'digitalExperienceMobileDeviceAnrRate',
    render: (rate: number | null) => {
      if (rate === null) {
        return (
          <EuiToolTip content={NOT_ENOUGH_USERS_TOOLTIP}>
            <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
          </EuiToolTip>
        );
      }
      if (rate > DEVICE_ANR_RATE_THRESHOLD) {
        return (
          <EuiToolTip content={ABOVE_THRESHOLD_TOOLTIP}>
            <EuiTextColor color="danger" tabIndex={0}>
              {formatPrecisePercent(rate)}
            </EuiTextColor>
          </EuiToolTip>
        );
      }
      return formatPrecisePercent(rate);
    },
  },
];

/**
 * The Android device models with the most users, each with its ANR rate against Google Play's,
 * `PAGE_SIZE` a page so the panel stays about as tall as the chart beside it.
 */
export function DeviceAnrTable({ devices }: { devices: MobileDeviceAnrRate[] }) {
  const formatters = useFormatters();

  return (
    <EuiPanel hasBorder data-test-subj="digitalExperienceMobileDeviceAnrTable">
      <PanelHeader title={TITLE} tooltip={DESCRIPTION} />
      <EuiInMemoryTable<MobileDeviceAnrRate>
        tableCaption={TITLE}
        tableLayout="auto"
        items={devices}
        itemId="model"
        rowHeader="model"
        columns={columns(formatters)}
        sorting={{ sort: { field: 'users', direction: 'desc' } }}
        pagination={
          devices.length > PAGE_SIZE ? { pageSize: PAGE_SIZE, showPerPageOptions: false } : false
        }
      />
    </EuiPanel>
  );
}
