/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';
import React, { lazy, Suspense } from 'react';
import { EuiSkeletonText } from '@elastic/eui';
import type { HttpStart } from '@kbn/core-http-browser';
import type { ChangeHistoryInsightsProps } from '../types';

const ChangeHistoryInsightsLazy = lazy(() =>
  import('./change_history_insights').then(({ ChangeHistoryInsightsView }) => ({
    default: ChangeHistoryInsightsView,
  }))
);

export const createLazyChangeHistoryInsights = (
  http: HttpStart
): ComponentType<ChangeHistoryInsightsProps> => {
  const ChangeHistoryInsights = (props: ChangeHistoryInsightsProps) => (
    <Suspense fallback={<EuiSkeletonText lines={4} />}>
      {'data' in props ? (
        <ChangeHistoryInsightsLazy {...props} />
      ) : (
        <ChangeHistoryInsightsLazy {...props} http={http} />
      )}
    </Suspense>
  );
  return ChangeHistoryInsights;
};
