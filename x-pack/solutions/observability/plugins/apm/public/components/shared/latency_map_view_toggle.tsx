/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonGroup } from '@elastic/eui';
import type { EuiButtonGroupOptionProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

export type MetricsView = 'latencyMap' | 'metrics';

const METRICS_VIEW_OPTIONS: Array<EuiButtonGroupOptionProps & { id: MetricsView }> = [
  {
    id: 'latencyMap',
    label: i18n.translate('xpack.apm.latencyMap.latencyMapViewButtonLabel', {
      defaultMessage: 'Latency map',
    }),
    iconType: 'chartHeatmap',
    'data-test-subj': 'latencyMapLatencyMapToggle',
  },
  {
    id: 'metrics',
    label: i18n.translate('xpack.apm.latencyMap.keyMetricsViewButtonLabel', {
      defaultMessage: 'Key metrics',
    }),
    iconType: 'chartLine',
    'data-test-subj': 'latencyMapKeyMetricsToggle',
  },
];

/** The switch between the key metrics of a flyout and its latency map, the map first. */
export function LatencyMapViewToggle({
  view,
  onChange,
}: {
  view: MetricsView;
  onChange: (view: MetricsView) => void;
}) {
  return (
    <EuiButtonGroup
      legend={i18n.translate('xpack.apm.latencyMap.metricsViewGroupAriaLabel', {
        defaultMessage: 'Key metrics or latency map',
      })}
      buttonSize="compressed"
      isFullWidth
      idSelected={view}
      options={METRICS_VIEW_OPTIONS}
      onChange={(id) => onChange(id === 'latencyMap' ? 'latencyMap' : 'metrics')}
      data-test-subj="latencyMapMetricsViewToggle"
    />
  );
}
