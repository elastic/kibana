/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { fetchApplicationSlos } from './slo_api';
import { sortByStatus, type DigitalExperienceSlo } from './slo_items';
import { useSlos } from './slo_context';

const NO_SLOS: DigitalExperienceSlo[] = [];

/**
 * The SLOs written from a template for an application, worst first. Empty without the SLO plugin
 * or the privilege to read SLOs, and when they can't be loaded: the chips they back are an extra
 * of a page that has its data without them.
 */
export const useApplicationSlos = (
  serviceName: string
): { slos: DigitalExperienceSlo[]; isLoading: boolean; refresh: () => void } => {
  const { http } = useKibanaServices();
  const { canReadSlos, slosRevision } = useSlos();
  const [slos, setSlos] = useState<DigitalExperienceSlo[]>(NO_SLOS);
  const [isLoading, setIsLoading] = useState(canReadSlos);
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);

  useEffect(() => {
    if (!canReadSlos) {
      setSlos(NO_SLOS);
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    setIsLoading(true);
    fetchApplicationSlos(http, serviceName, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) {
          setSlos(sortByStatus(found));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSlos(NO_SLOS);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
    return () => controller.abort();
  }, [http, serviceName, canReadSlos, slosRevision, refreshCount]);

  return { slos, isLoading, refresh };
};
