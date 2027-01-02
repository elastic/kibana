/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useState } from 'react';
import { useExternalServices } from '../../../context/external_services';

/**
 * Whether the trace documents may be only the traces a tail sampling policy kept, asked of
 * APM through the Discover features. Without APM, or when asking fails, the answer is no:
 * the notice is advice, never a reason for an error.
 */
export const useTailSamplingStatus = (): {
  isTailSamplingEnabled: boolean;
  getTracesPageHref?: (range: { rangeFrom: string; rangeTo: string }) => string;
} => {
  const feature = useExternalServices()?.discoverShared?.features.registry.getById(
    'observability-traces-fetch-tail-sampling-status'
  );
  const [isTailSamplingEnabled, setIsTailSamplingEnabled] = useState(false);

  useEffect(() => {
    if (!feature) {
      return;
    }
    const controller = new AbortController();
    feature
      .fetchTailSamplingStatus(controller.signal)
      .then(({ tailSamplingEnabled }) => {
        if (!controller.signal.aborted) {
          setIsTailSamplingEnabled(tailSamplingEnabled);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setIsTailSamplingEnabled(false);
        }
      });
    return () => controller.abort();
  }, [feature]);

  return {
    isTailSamplingEnabled: Boolean(feature) && isTailSamplingEnabled,
    getTracesPageHref: feature?.getTracesPageHref,
  };
};
