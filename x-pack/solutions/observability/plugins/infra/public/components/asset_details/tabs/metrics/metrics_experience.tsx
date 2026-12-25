/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findInventoryFields } from '@kbn/metrics-data-access-plugin/common';
import { buildMetricsEsqlQuery, ObservabilityMetricsTab } from '@kbn/observability-plugin/public';
import React, { useMemo } from 'react';
import { useMetricsExperienceServices } from '../../../../hooks/use_metrics_experience_services';
import { useReloadRequestTimeContext } from '../../../../hooks/use_reload_request_time';
import { useAssetDetailsRenderPropsContext } from '../../hooks/use_asset_details_render_props';
import { useDataViewsContext } from '../../hooks/use_data_views';
import { useDatePickerContext } from '../../hooks/use_date_picker';

export const AssetMetricsExperience = ({ legacyMetrics }: { legacyMetrics: React.ReactNode }) => {
  const { entity } = useAssetDetailsRenderPropsContext();
  const { metrics } = useDataViewsContext();
  const { dateRange, getParsedDateRange } = useDatePickerContext();
  const { reloadRequestTime } = useReloadRequestTimeContext();
  const { metricsServices, storage, http, externalServices, discoverLocator } =
    useMetricsExperienceServices();
  const parsedDateRange = getParsedDateRange();
  const metricsQuery = useMemo(() => {
    const indexPattern = metrics.dataView?.getIndexPattern();
    if (!indexPattern) {
      return undefined;
    }

    return buildMetricsEsqlQuery({
      indexPattern,
      conditions: [
        {
          type: 'equals',
          fields: [findInventoryFields(entity.type).id],
          value: entity.id,
        },
      ],
    });
  }, [entity.id, entity.type, metrics.dataView]);

  return (
    <ObservabilityMetricsTab
      legacyMetrics={legacyMetrics}
      query={metricsQuery}
      relativeTimeRange={dateRange}
      timeRange={parsedDateRange}
      services={metricsServices}
      storage={storage}
      http={http}
      profileId={`infra-${entity.type}-metrics`}
      preferenceKey={`${entity.type}:${encodeURIComponent(entity.id)}`}
      discoverLocator={discoverLocator}
      refreshKey={reloadRequestTime}
      externalServices={externalServices}
    />
  );
};
