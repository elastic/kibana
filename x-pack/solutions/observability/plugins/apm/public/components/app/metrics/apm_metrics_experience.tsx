/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMIndices } from '@kbn/apm-sources-access-plugin/common/config_schema';
import type { DataView } from '@kbn/data-views-plugin/common';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { Storage } from '@kbn/kibana-utils-browser';
import {
  ObservabilityMetricsTab,
  type MetricsEsqlCondition,
} from '@kbn/observability-plugin/public';
import type { UnifiedHistogramServices } from '@kbn/unified-histogram';
import React, { useMemo } from 'react';
import type { ApmPluginStartDeps } from '../../../plugin';
import { useApmPluginContext } from '../../../context/apm_plugin/use_apm_plugin_context';
import { useTimeRange } from '../../../hooks/use_time_range';
import { buildApmMetricsQuery } from './build_apm_metrics_query';

export function ApmMetricsExperience({
  dataView,
  apmIndices,
  environment,
  kuery,
  rangeFrom,
  rangeTo,
  conditions,
  legacyMetrics,
  profileId,
  preferenceKey,
  toolbarControls,
}: {
  dataView?: DataView;
  apmIndices?: APMIndices;
  environment?: string;
  kuery?: string;
  rangeFrom: string;
  rangeTo: string;
  conditions?: readonly MetricsEsqlCondition[];
  legacyMetrics?: React.ReactNode;
  profileId: string;
  preferenceKey: string;
  toolbarControls?: React.ReactNode;
}) {
  const { core, share } = useApmPluginContext();
  const { services } = useKibana<Omit<ApmPluginStartDeps, 'storage'> & { storage: Storage }>();
  const { start, end, timeRangeId } = useTimeRange({ rangeFrom, rangeTo });

  const metricsQuery = useMemo(
    () =>
      buildApmMetricsQuery({
        apmIndices,
        dataView,
        environment,
        kuery,
        conditions,
      }),
    [apmIndices, conditions, dataView, environment, kuery]
  );

  const metricsServices = useMemo<UnifiedHistogramServices>(
    () => ({
      data: services.data,
      uiActions: services.uiActions,
      uiSettings: services.uiSettings,
      fieldFormats: services.fieldFormats,
      lens: services.lens,
      storage: services.storage,
      capabilities: core.application.capabilities,
      dataViews: services.dataViews,
      fieldsMetadata: services.fieldsMetadata,
      analytics: core.analytics,
    }),
    [core.analytics, core.application.capabilities, services]
  );

  return (
    <ObservabilityMetricsTab
      legacyMetrics={legacyMetrics}
      query={metricsQuery}
      relativeTimeRange={{ from: rangeFrom, to: rangeTo }}
      timeRange={{ from: start, to: end }}
      services={metricsServices}
      storage={services.storage}
      http={core.http}
      profileId={profileId}
      preferenceKey={preferenceKey}
      discoverLocator={share.url.locators.get(DISCOVER_APP_LOCATOR)}
      refreshKey={timeRangeId}
      externalServices={{
        notifications: core.notifications,
        docLinks: core.docLinks,
        featureFlags: core.featureFlags,
        dataViews: services.dataViews,
      }}
      toolbarControls={toolbarControls}
    />
  );
}
