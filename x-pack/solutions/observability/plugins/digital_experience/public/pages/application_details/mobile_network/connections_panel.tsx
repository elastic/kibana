/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiInMemoryTable, EuiText } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { MobileConnection } from '../../../../common/types/network';
import { DataPanel } from '../../../components/data_panel';
import { useFormatters } from '../../../hooks/use_formatters';
import { metricColumnPreset } from '../../../utils/column_presets';
import { formatDurationMs } from '../../../utils/format_duration';
import { FAILURE_RATE_TOOLTIP } from './endpoints_panel';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.network.connections.title', {
  defaultMessage: 'Connections',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.mobile.network.connections.subtitle', {
  defaultMessage:
    'The requests by the connection type and carrier the device reported when it made them. Carriers are only reported on cellular.',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.mobile.network.connections.empty', {
  defaultMessage: 'No HTTP requests in this time range.',
});

const CONNECTION_TYPE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.connections.connectionType',
  { defaultMessage: 'Connection type' }
);

const CARRIER_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.connections.carrier', {
  defaultMessage: 'Carrier',
});

const REQUESTS_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.connections.requests',
  { defaultMessage: 'Requests' }
);

const P95_LABEL = i18n.translate('xpack.digitalExperience.mobile.network.connections.p95', {
  defaultMessage: 'Duration (p95)',
});

const FAILURE_RATE_LABEL = i18n.translate(
  'xpack.digitalExperience.mobile.network.connections.failureRate',
  { defaultMessage: 'Failure rate' }
);

/** The requests of the application by connection type and carrier, with their p95 and failure rate. */
export function ConnectionsPanel({
  connections,
  isLoading,
}: {
  connections: MobileConnection[];
  isLoading: boolean;
}) {
  const { formatNumber, formatPercent } = useFormatters();

  const columns: Array<EuiBasicTableColumn<MobileConnection>> = [
    {
      field: 'connectionType',
      name: CONNECTION_TYPE_LABEL,
      render: (connectionType: string | null) => {
        return connectionType ?? <EmptyCellValue />;
      },
    },
    {
      field: 'carrier',
      name: CARRIER_LABEL,
      render: (carrier: string | null) => {
        return carrier ?? <EmptyCellValue />;
      },
    },
    {
      field: 'count',
      name: REQUESTS_LABEL,
      sortable: true,
      ...metricColumnPreset<MobileConnection>(),
      render: (count: number) => {
        return formatNumber(count);
      },
    },
    {
      field: 'p95Ms',
      name: P95_LABEL,
      sortable: true,
      ...metricColumnPreset<MobileConnection>(),
      render: (p95Ms: number | null) => {
        return p95Ms === null ? <EmptyCellValue /> : formatDurationMs(p95Ms);
      },
    },
    {
      field: 'failureRate',
      name: FAILURE_RATE_LABEL,
      description: FAILURE_RATE_TOOLTIP,
      sortable: true,
      ...metricColumnPreset<MobileConnection>(),
      render: (failureRate: number | null) => {
        if (failureRate === null) {
          return <EmptyCellValue />;
        }
        return (
          <EuiText
            size="s"
            color={failureRate > 0 ? 'danger' : 'subdued'}
            data-test-subj="digitalExperienceMobileNetworkConnectionFailureRate"
          >
            {formatPercent(failureRate)}
          </EuiText>
        );
      },
    },
  ];

  return (
    <DataPanel
      title={TITLE}
      subtitle={SUBTITLE}
      isLoading={isLoading}
      isEmpty={connections.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      data-test-subj="digitalExperienceMobileNetworkConnections"
    >
      <EuiInMemoryTable<MobileConnection>
        tableCaption={TITLE}
        items={connections}
        columns={columns}
        sorting={{ sort: { field: 'count', direction: 'desc' } }}
      />
    </DataPanel>
  );
}
