/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { MetricsEsqlCondition } from '@kbn/observability-plugin/public';
import { KbnDangerCallout } from '@kbn/ui-callout';
import React, { useMemo } from 'react';
import { useAdHocApmDataView } from '../../../hooks/use_adhoc_apm_data_view';
import { useApmParams } from '../../../hooks/use_apm_params';
import { isFailure, isPending, useFetcher } from '../../../hooks/use_fetcher';
import { RedirectTo } from '../../routing/redirect_to';
import { ApmMetricsExperience } from '../metrics/apm_metrics_experience';

export function ServiceGroupMetrics() {
  const {
    query: { environment, kuery, rangeFrom, rangeTo, serviceGroup },
  } = useApmParams('/service-groups/metrics');
  const { dataView, apmIndices } = useAdHocApmDataView();
  const { data, error, status } = useFetcher(
    (callApmApi) => {
      if (serviceGroup) {
        return callApmApi('GET /internal/apm/service-group', {
          params: { query: { serviceGroup } },
        });
      }
    },
    [serviceGroup]
  );
  const conditions = useMemo<MetricsEsqlCondition[]>(
    () => (data?.serviceGroup.kuery ? [{ type: 'kql', value: data.serviceGroup.kuery }] : []),
    [data?.serviceGroup.kuery]
  );

  if (!serviceGroup) {
    return <RedirectTo pathname="/services" />;
  }

  if (serviceGroup && isPending(status)) {
    return (
      <EuiFlexGroup justifyContent="center">
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner size="xl" />
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  if (serviceGroup && isFailure(status)) {
    return (
      <KbnDangerCallout
        announceOnMount
        title={i18n.translate('xpack.apm.serviceGroupMetrics.loadErrorTitle', {
          defaultMessage: 'Unable to load service group metrics',
        })}
        text={error?.body?.message ?? error?.message}
      />
    );
  }

  return (
    <ApmMetricsExperience
      dataView={dataView}
      apmIndices={apmIndices}
      environment={environment}
      kuery={kuery}
      rangeFrom={rangeFrom}
      rangeTo={rangeTo}
      conditions={conditions}
      profileId="apm-service-group-metrics"
      preferenceKey={`service-group:${encodeURIComponent(serviceGroup || 'all')}`}
    />
  );
}
