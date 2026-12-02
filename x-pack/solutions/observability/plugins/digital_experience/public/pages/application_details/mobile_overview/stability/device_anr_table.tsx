/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiSpacer,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { DEVICE_ANR_RATE_THRESHOLD, MIN_DEVICE_USERS } from '../../../../../common/mobile/freezes';
import type { MobileDeviceAnrRate } from '../../../../../common/types/mobile';
import type { Formatters } from '../../../../hooks/use_formatters';
import { useFormatters } from '../../../../hooks/use_formatters';
import { MOBILE_USERS_DESCRIPTION, NOT_ENOUGH_DATA_LABEL } from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { DEVICE_ANR_RATE_DESCRIPTION } from './freeze_rate_labels';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.title', {
  defaultMessage: 'ANR rate by Android device',
});

const MODEL_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.model', {
  defaultMessage: 'Device model',
});

const USERS_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.users', {
  defaultMessage: 'Users',
});

const RATE_COLUMN = i18n.translate('xpack.digitalExperience.mobile.deviceAnrTable.rate', {
  defaultMessage: 'ANR rate',
});

const NOT_ENOUGH_USERS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.deviceAnrTable.notEnoughUsers',
  {
    defaultMessage:
      'A device model needs at least {minUsers} users in the time range to show an ANR rate.',
    values: { minUsers: MIN_DEVICE_USERS },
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
    nameTooltip: { content: MOBILE_USERS_DESCRIPTION },
    ...metricColumnPreset<MobileDeviceAnrRate>(),
    render: (users: number) => formatNumber(users),
  },
  {
    field: 'rate',
    name: RATE_COLUMN,
    nameTooltip: { content: DEVICE_ANR_RATE_DESCRIPTION },
    ...metricColumnPreset<MobileDeviceAnrRate>(),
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

/** The Android device models with the most users, each with its ANR rate against Google Play's. */
export function DeviceAnrTable({ devices }: { devices: MobileDeviceAnrRate[] }) {
  const formatters = useFormatters();

  return (
    <EuiPanel hasBorder data-test-subj="digitalExperienceMobileDeviceAnrTable">
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>{TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiIconTip content={DEVICE_ANR_RATE_DESCRIPTION} type="info" />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiBasicTable<MobileDeviceAnrRate>
        tableCaption={TITLE}
        tableLayout="auto"
        items={devices}
        itemId="model"
        rowHeader="model"
        columns={columns(formatters)}
      />
    </EuiPanel>
  );
}
