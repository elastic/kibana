/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { PLUGIN_ID, WEB_CRAWL_INFERENCE_ENDPOINTS_PATH } from '../../common/constants';
import type {
  WebCrawlInferenceEndpoint,
  WebCrawlInferenceEndpointsResponse,
} from '../../common/types';
import { useWebCrawlerServices } from '../context';
import type { WebCrawlHttpError } from './use_web_crawls';

export const WEB_CRAWL_INFERENCE_ENDPOINTS_QUERY_KEY = [PLUGIN_ID, 'inferenceEndpoints'];

/**
 * The inference endpoints a crawl can fetch pages with, the default one first. Undefined until
 * they are known, and when they could not be listed: the server then answers for a crawl.
 */
export const useWebCrawlInferenceEndpoints = (): WebCrawlInferenceEndpoint[] | undefined => {
  const { http } = useWebCrawlerServices();
  const { data } = useQuery<WebCrawlInferenceEndpointsResponse, WebCrawlHttpError>({
    queryKey: WEB_CRAWL_INFERENCE_ENDPOINTS_QUERY_KEY,
    queryFn: () => http.get<WebCrawlInferenceEndpointsResponse>(WEB_CRAWL_INFERENCE_ENDPOINTS_PATH),
    retry: false,
    refetchOnWindowFocus: true,
  });
  return data?.endpoints;
};
