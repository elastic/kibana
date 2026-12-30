/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useState } from 'react';
import { pick } from 'lodash';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core/public';
import {
  PLUGIN_ID,
  WEB_CRAWLS_PATH,
  WEB_CRAWL_CANCEL_PATH,
  WEB_CRAWL_PATH,
} from '../../common/constants';
import type { WebCrawl, WebCrawlListResponse, WebCrawlStartRequest } from '../../common/types';
import type { WebCrawlerServices } from '../types';

export const WEB_CRAWL_POLL_INTERVAL_MS = 3000;
export const WEB_CRAWL_EXPECTED_START_MS = 30000;
export const WEB_CRAWLS_QUERY_KEY = [PLUGIN_ID, 'webCrawls'];

export type WebCrawlHttpError = IHttpFetchError<ResponseErrorBody>;

export const getWebCrawlErrorMessage = (error: WebCrawlHttpError | null): string | undefined =>
  error ? (error.body?.message ?? error.message) : undefined;

const LIST_QUERY_KEY = [...WEB_CRAWLS_QUERY_KEY, 'list'];

export const toStartRequest = (crawl: WebCrawl): WebCrawlStartRequest =>
  pick(crawl, [
    'url',
    'maxDepth',
    'maxDocuments',
    'includePaths',
    'excludePaths',
    'indexName',
    'inferenceId',
    'seedUrls',
    'sitemapUrls',
    'fileExtensions',
  ]);

const toCrawlPath = (path: string, id: string): string =>
  path.replace('{id}', encodeURIComponent(id));

export const useWebCrawls = () => {
  const { http } = useKibana<WebCrawlerServices>().services;
  const queryClient = useQueryClient();
  const refreshCrawls = () => queryClient.invalidateQueries({ queryKey: LIST_QUERY_KEY });
  const [expectCrawlUntil, setExpectCrawlUntil] = useState(0);
  const postCrawl = (request: WebCrawlStartRequest) =>
    http.post<WebCrawl>(WEB_CRAWLS_PATH, { body: JSON.stringify(request) });

  const {
    data,
    isLoading,
    error: listError,
  } = useQuery<WebCrawlListResponse, WebCrawlHttpError>({
    queryKey: LIST_QUERY_KEY,
    queryFn: () => http.get<WebCrawlListResponse>(WEB_CRAWLS_PATH),
    retry: false,
    refetchInterval: (list) =>
      list?.crawls.some(({ status }) => status === 'running') || Date.now() < expectCrawlUntil
        ? WEB_CRAWL_POLL_INTERVAL_MS
        : false,
  });

  const start = useMutation<WebCrawl, WebCrawlHttpError, WebCrawlStartRequest>({
    mutationFn: postCrawl,
    onSuccess: refreshCrawls,
  });

  // One mutation for all row actions, so only the error of the most recent one shows
  const { mutate: act, ...action } = useMutation<
    unknown,
    WebCrawlHttpError,
    () => Promise<unknown>
  >({ mutationFn: (run) => run(), onSuccess: refreshCrawls });

  return {
    crawls: data?.crawls ?? [],
    isLoading,
    listErrorMessage: getWebCrawlErrorMessage(listError),
    startCrawl: start.mutate,
    isStarting: start.isLoading,
    startErrorMessage: getWebCrawlErrorMessage(start.error),
    stopCrawl: (id: string) => act(() => http.post(toCrawlPath(WEB_CRAWL_CANCEL_PATH, id))),
    deleteCrawl: (id: string) => act(() => http.delete(toCrawlPath(WEB_CRAWL_PATH, id))),
    crawlAgain: (crawl: WebCrawl) => act(() => postCrawl(toStartRequest(crawl))),
    // A queued workflow run takes a while to show up as a crawl, so we poll for it
    expectCrawl: () => {
      setExpectCrawlUntil(Date.now() + WEB_CRAWL_EXPECTED_START_MS);
      return refreshCrawls();
    },
    isActing: action.isLoading,
    actionErrorMessage: getWebCrawlErrorMessage(action.error),
  };
};
