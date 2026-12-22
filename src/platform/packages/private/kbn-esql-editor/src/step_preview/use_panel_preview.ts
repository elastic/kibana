/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { getStepPreviewQuery, type StepPreviewRequest } from '@kbn/esql-browser';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { getESQLTimeField } from '@kbn/esql-utils';

export interface PanelPreview {
  request: StepPreviewRequest;
  isLoading: boolean;
  /** The rows of the step. Those of the step before stay until the new ones arrive. */
  result?: Pick<ESQLSearchResponse, 'columns' | 'values'>;
  error?: Error;
}

interface UsePanelPreviewParams {
  http: CoreStart['http'];
  data: DataPublicPluginStart;
  esqlVariables?: ESQLControlVariable[];
  projectRouting?: string;
}

/**
 * Runs step previews for an application that does not show them itself. A new preview cancels the
 * one before it. The rows use the time range of the page, but not its filters.
 */
export const usePanelPreview = ({
  http,
  data,
  esqlVariables,
  projectRouting,
}: UsePanelPreviewParams) => {
  const [preview, setPreview] = useState<PanelPreview>();
  const abortControllerRef = useRef<AbortController>();

  const closePreview = useCallback(() => {
    abortControllerRef.current?.abort();
    setPreview(undefined);
  }, []);

  useEffect(() => () => abortControllerRef.current?.abort(), []);

  const runPreview = useCallback(
    async (request: StepPreviewRequest) => {
      abortControllerRef.current?.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      const { signal } = abortController;

      setPreview((previous) => ({ request, isLoading: true, result: previous?.result }));
      try {
        const timeField = await getESQLTimeField({ query: request.query, http, projectRouting });
        if (signal.aborted) {
          return;
        }
        const { rawResponse } = await data.search.esql(
          {
            query: getStepPreviewQuery(request.steps[request.activeIndex]),
            dropNullColumns: true,
            projectRouting,
            kibanaQueryContext: {
              timeRange: data.query.timefilter.timefilter.getTime(),
              timeField,
              esqlVariables,
            },
          },
          { abortSignal: signal }
        );
        if (!signal.aborted) {
          setPreview({ request, isLoading: false, result: rawResponse });
        }
      } catch (caught) {
        if (!signal.aborted) {
          const error = caught instanceof Error ? caught : new Error(String(caught));
          setPreview({ request, isLoading: false, error });
        }
      }
    },
    [data, esqlVariables, http, projectRouting]
  );

  const active = useMemo(
    () => preview && { query: preview.request.query, index: preview.request.activeIndex },
    [preview]
  );

  return { preview, active, runPreview, closePreview };
};
