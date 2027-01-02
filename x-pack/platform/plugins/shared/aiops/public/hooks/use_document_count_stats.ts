/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestCancellationManager } from '@kbn/ml-cancellable-search';
import { useCallback, useEffect, useRef, useState } from 'react';
import { lastValueFrom } from 'rxjs';

import { i18n } from '@kbn/i18n';
import type { ToastsStart } from '@kbn/core/public';
import { stringHash } from '@kbn/ml-string-hash';
import { createRandomSamplerWrapper } from '@kbn/ml-random-sampler-utils';
import { extractErrorMessage, extractErrorProperties } from '@kbn/ml-error-utils';
import { RANDOM_SAMPLER_SEED } from '@kbn/aiops-log-rate-analysis/constants';
import type { DocumentCountStats } from '@kbn/aiops-log-rate-analysis/types';

import type { DocumentStatsSearchStrategyParams } from '../get_document_stats';
import { getEsqlDocumentCountStats } from '../get_esql_document_stats';
import { getDocumentCountStatsRequest, processDocumentCountStats } from '../get_document_stats';

import { useAiopsAppContext } from './use_aiops_app_context';

export interface DocumentStats {
  sampleProbability: number;
  totalCount: number;
  documentCountStats?: DocumentCountStats;
  documentCountStatsCompare?: DocumentCountStats;
  /** Set when loading the document counts failed. */
  errorMessage?: string;
}

function displayError(toastNotifications: ToastsStart, index: string, err: any) {
  if (err.statusCode === 500) {
    toastNotifications.addError(err, {
      title: i18n.translate('xpack.aiops.index.dataLoader.internalServerErrorMessage', {
        defaultMessage:
          'Error loading data in index {index}. {message}. ' +
          'The request may have timed out. Try using a smaller sample size or narrowing the time range.',
        values: {
          index,
          message: err.error ?? err.message,
        },
      }),
    });
  } else {
    toastNotifications.addError(err, {
      title: i18n.translate('xpack.aiops.index.errorLoadingDataMessage', {
        defaultMessage: 'Error loading data in index {index}. {message}.',
        values: {
          index,
          message: err.error ?? err.message,
        },
      }),
    });
  }
}

export function useDocumentCountStats<TParams extends DocumentStatsSearchStrategyParams>(
  searchParams: TParams | undefined,
  searchParamsCompare: TParams | undefined,
  lastRefresh: number,
  changePointsByDefault = true,
  requestCancellationManager?: RequestCancellationManager,
  projectRoutingOverride?: string,
  onLoadingChange?: (isLoading: boolean) => void,
  esqlQuery?: string
): DocumentStats {
  const {
    data,
    searchSessionId,
    notifications: { toasts },
    cps,
  } = useAiopsAppContext();

  const abortCtrl = useRef(new AbortController());
  // Only the latest request may report that loading finished, a superseded request
  // finishing late must not clear the loading state of the one that replaced it.
  const latestRequestId = useRef(0);

  const [documentStats, setDocumentStats] = useState<DocumentStats>({
    sampleProbability: 1,
    totalCount: 0,
  });

  const [documentStatsCache, setDocumentStatsCache] = useState<Record<string, DocumentStats>>({});

  const cacheKey = stringHash(
    `${JSON.stringify(searchParams)}_${JSON.stringify(searchParamsCompare)}_${esqlQuery ?? ''}`
  );

  const fetchDocumentCountData = useCallback(async () => {
    const requestId = ++latestRequestId.current;

    if (!searchParams) return;

    if (documentStatsCache[cacheKey]) {
      setDocumentStats(documentStatsCache[cacheKey]);
      onLoadingChange?.(false);
      return;
    }

    // The panel was cancelled and no new load has started yet, don't start requests.
    if (requestCancellationManager?.signal.aborted) {
      onLoadingChange?.(false);
      return;
    }

    onLoadingChange?.(true);

    let signal = abortCtrl.current.signal;
    try {
      abortCtrl.current = new AbortController();
      signal = requestCancellationManager
        ? AbortSignal.any([abortCtrl.current.signal, requestCancellationManager.signal])
        : abortCtrl.current.signal;

      if (
        esqlQuery !== undefined &&
        searchParams.timeFieldName !== undefined &&
        searchParams.earliest !== undefined &&
        searchParams.latest !== undefined &&
        searchParams.intervalMs !== undefined &&
        searchParams.intervalMs > 0
      ) {
        const { totalCount, documentCountStats } = await getEsqlDocumentCountStats({
          esql: esqlQuery,
          search: data.search,
          timeFieldName: searchParams.timeFieldName,
          earliest: searchParams.earliest,
          latest: searchParams.latest,
          intervalMs: searchParams.intervalMs,
          searchQuery: searchParams.searchQuery,
          signal,
          sessionId: searchSessionId,
        });
        const esqlStats: DocumentStats = { sampleProbability: 1, documentCountStats, totalCount };
        setDocumentStats(esqlStats);
        setDocumentStatsCache({ ...documentStatsCache, [cacheKey]: esqlStats });
        return;
      }

      const projectRouting = projectRoutingOverride ?? cps?.cpsManager?.getDefaultProjectRouting();
      if (projectRouting) {
        if (searchParams) {
          searchParams.projectRouting = projectRouting;
        }
        if (searchParamsCompare) {
          searchParamsCompare.projectRouting = projectRouting;
        }
      }

      const totalHitsParams = {
        ...searchParams,
        selectedSignificantItem: undefined,
        trackTotalHits: true,
      };

      const totalHitsResp = await lastValueFrom(
        data.search.search(
          {
            params: getDocumentCountStatsRequest(totalHitsParams, undefined, changePointsByDefault),
          },
          { abortSignal: signal, sessionId: searchSessionId }
        )
      );
      const totalHitsStats = processDocumentCountStats(totalHitsResp?.rawResponse, searchParams);
      const totalCount = totalHitsStats?.totalCount ?? 0;

      const randomSamplerWrapper = createRandomSamplerWrapper({
        totalNumDocs: totalCount,
        seed: RANDOM_SAMPLER_SEED,
      });

      const resp = await lastValueFrom(
        data.search.search(
          {
            params: getDocumentCountStatsRequest(
              { ...searchParams, trackTotalHits: false },
              randomSamplerWrapper,
              false,
              searchParamsCompare === undefined && changePointsByDefault
            ),
          },
          { abortSignal: signal, sessionId: searchSessionId }
        )
      );

      const documentCountStats = processDocumentCountStats(
        resp?.rawResponse,
        searchParams,
        randomSamplerWrapper
      );

      const newStats: DocumentStats = {
        sampleProbability: randomSamplerWrapper.probability,
        documentCountStats,
        totalCount,
      };

      if (searchParamsCompare) {
        const respCompare = await lastValueFrom(
          data.search.search(
            {
              params: getDocumentCountStatsRequest(
                { ...searchParamsCompare, trackTotalHits: false },
                randomSamplerWrapper
              ),
            },
            { abortSignal: signal, sessionId: searchSessionId }
          )
        );

        const documentCountStatsCompare = processDocumentCountStats(
          respCompare?.rawResponse,
          searchParamsCompare,
          randomSamplerWrapper
        );

        newStats.documentCountStatsCompare = documentCountStatsCompare;
        newStats.totalCount = totalCount;
      }

      setDocumentStats(newStats);
      setDocumentStatsCache({
        ...documentStatsCache,
        [cacheKey]: newStats,
      });
    } catch (error) {
      // An `AbortError` gets triggered when a user cancels a request by navigating away, we need to ignore these errors.
      // Aborting with `AbortReason.REPLACED` does not surface as `AbortError`; the composed signal is aborted instead.
      if (signal.aborted || error.name === 'AbortError') {
        return;
      }
      displayError(toasts, searchParams!.index, extractErrorProperties(error));
      setDocumentStats((previous) => ({
        ...previous,
        errorMessage: extractErrorMessage(error),
      }));
    } finally {
      if (requestId === latestRequestId.current) {
        onLoadingChange?.(false);
      }
    }
    // custom comparison
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data?.search,
    searchSessionId,
    documentStatsCache,
    cacheKey,
    requestCancellationManager,
    projectRoutingOverride,
    onLoadingChange,
  ]);

  useEffect(
    function getDocumentCountData() {
      fetchDocumentCountData();
      return () => abortCtrl.current.abort();
    },
    [fetchDocumentCountData, lastRefresh]
  );

  // Clear the document count stats cache when the outer page (date picker/search bar) triggers a refresh.
  useEffect(() => {
    setDocumentStatsCache({});
  }, [lastRefresh]);

  return documentStats;
}
