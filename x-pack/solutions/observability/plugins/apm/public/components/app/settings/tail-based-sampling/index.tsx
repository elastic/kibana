/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY } from '../../../../../common/apm_feature_flags';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { TailBasedSamplingEmptyState } from './empty_state';

export function TailBasedSamplingSettings() {
  const { core } = useApmPluginContext();
  const managedTailBasedSamplingEnabled = core.featureFlags.useBooleanValue(
    APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY,
    false
  );

  if (!managedTailBasedSamplingEnabled) {
    return null;
  }

  return (
    <>
      <EuiSpacer size="m" />
      <EuiTitle size="m">
        <h2>
          {i18n.translate('xpack.apm.tailBasedSampling.pageTitle', {
            defaultMessage: 'Tail-based sampling',
          })}
        </h2>
      </EuiTitle>
      <EuiSpacer size="l" />
      {/* TODO: show this only when GET /internal/tail_sampling returns saved: false. */}
      <TailBasedSamplingEmptyState />
    </>
  );
}
