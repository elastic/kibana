/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { ApplicationAnnotation, NewAnnotation } from '../../common/annotations';
import { useKibanaServices } from '../hooks/use_kibana_services';
import { useTimeRange } from '../hooks/use_time_range';
import { createAnnotation, deleteAnnotation, findAnnotations } from './annotations_client';

export interface ApplicationAnnotations {
  /** The annotations that start within the time range; empty while loading or when they cannot be read. */
  annotations: ApplicationAnnotation[];
  isLoading: boolean;
  /** Why the annotations could not be read, e.g. no license or no permission. */
  error: Error | undefined;
  create: (annotation: Omit<NewAnnotation, 'serviceName'>) => Promise<void>;
  remove: (id: string) => Promise<void>;
  refresh: () => void;
}

/** The annotations of an application over the page's time range, with what adds and removes one. */
export const useApplicationAnnotations = (serviceName: string): ApplicationAnnotations => {
  const { http } = useKibanaServices();
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();
  const [annotations, setAnnotations] = useState<ApplicationAnnotation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error>();
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    findAnnotations(http, {
      serviceName,
      start: rangeFrom,
      end: rangeTo,
      signal: controller.signal,
    })
      .then((found) => {
        setAnnotations(found);
        setError(undefined);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setAnnotations([]);
          setError(reason instanceof Error ? reason : new Error(String(reason)));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
    return () => controller.abort();
  }, [http, serviceName, rangeFrom, rangeTo, reloads]);

  const refresh = useCallback(() => setReloads((count) => count + 1), []);
  const create = useCallback(
    async (annotation: Omit<NewAnnotation, 'serviceName'>) => {
      await createAnnotation(http, { ...annotation, serviceName });
      refresh();
    },
    [http, serviceName, refresh]
  );
  const remove = useCallback(
    async (id: string) => {
      await deleteAnnotation(http, id);
      refresh();
    },
    [http, refresh]
  );

  return { annotations, isLoading, error, create, remove, refresh };
};
