/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldSpec } from '@kbn/data-views-plugin/common';
import { useEffect, useState } from 'react';
import { useKibana } from './use_kibana';
import { useFetchErrorToast } from './use_fetch_error_toast';

export function useStreamHasMetrics(streamName: string, indexMode?: string) {
  const {
    dependencies: {
      start: { dataViews },
    },
  } = useKibana();
  const showErrorToast = useFetchErrorToast();
  const isTimeSeries = indexMode === 'time_series';
  const [hasMetrics, setHasMetrics] = useState(isTimeSeries);

  useEffect(() => {
    let isCurrent = true;

    if (!isTimeSeries) {
      setHasMetrics(false);
      return;
    }

    setHasMetrics(true);
    dataViews
      .getFieldsForIndexPattern({ title: streamName })
      .then((fields) => {
        if (isCurrent) {
          setHasMetrics(hasTimeSeriesMetricField(fields));
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          showErrorToast(error);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [dataViews, isTimeSeries, showErrorToast, streamName]);

  return hasMetrics;
}

export function hasTimeSeriesMetricField(fields: FieldSpec[]): boolean {
  return fields.some((field) => field.timeSeriesMetric != null);
}
