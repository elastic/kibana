/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';

import { ModelSettings } from './components/feature_settings/model_settings';
import { useBreadcrumbs } from './hooks/use_breadcrumbs';
import { InferenceEndpointsProvider } from './providers/inference_endpoints_provider';
import { MODEL_SETTINGS_BREADCRUMB } from './translations';

export const ModelSettingsOverview: React.FC = () => {
  useBreadcrumbs(MODEL_SETTINGS_BREADCRUMB);

  return (
    <InferenceEndpointsProvider>
      <KibanaPageTemplate
        offset={0}
        restrictWidth={false}
        grow={false}
        data-test-subj="modelSettingsPage"
      >
        <ModelSettings />
      </KibanaPageTemplate>
    </InferenceEndpointsProvider>
  );
};
