/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useKibana } from '@kbn/kibana-react-plugin/public';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { UnifiedHistogramServices } from '@kbn/unified-histogram';
import { useMemo } from 'react';
import { useKibanaContextForPlugin } from './use_kibana';

export const useMetricsExperienceServices = () => {
  const { services } = useKibanaContextForPlugin();
  const {
    services: { storage },
  } = useKibana<{ storage: Storage }>();

  const metricsServices = useMemo<UnifiedHistogramServices>(
    () => ({
      data: services.data,
      uiActions: services.uiActions,
      uiSettings: services.uiSettings,
      fieldFormats: services.fieldFormats,
      lens: services.lens,
      storage,
      capabilities: services.application.capabilities,
      dataViews: services.dataViews,
      fieldsMetadata: services.fieldsMetadata,
      analytics: services.analytics,
    }),
    [services, storage]
  );

  return {
    metricsServices,
    storage,
    http: services.http,
    discoverLocator: services.share.url.locators.get(DISCOVER_APP_LOCATOR),
    externalServices: {
      notifications: services.notifications,
      docLinks: services.docLinks,
      featureFlags: services.featureFlags,
      dataViews: services.dataViews,
    },
  };
};
