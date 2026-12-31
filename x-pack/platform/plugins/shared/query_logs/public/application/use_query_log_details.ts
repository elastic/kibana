/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import type { HttpStart, IHttpFetchError } from '@kbn/core/public';
import { API_BASE_PATH } from '../../common/constants';
import type { QueryLogDetails } from '../../common/types';

export const useQueryLogDetails = (http: HttpStart, id: string) => {
  const [result, setResult] = useState<QueryLogDetails | 'notFound' | 'error'>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    http
      .get<QueryLogDetails>(`${API_BASE_PATH}/queries/${encodeURIComponent(id)}`, { signal })
      .then(
        (details) => {
          if (!signal.aborted) setResult(details);
        },
        (error: IHttpFetchError) => {
          if (!signal.aborted) setResult(error?.response?.status === 404 ? 'notFound' : 'error');
        }
      );
    return () => controller.abort();
  }, [http, id]);

  return result;
};
