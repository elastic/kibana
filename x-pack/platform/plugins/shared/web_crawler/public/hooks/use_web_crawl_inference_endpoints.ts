/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQuery } from '@kbn/react-query';
import { PLUGIN_ID, WEB_CRAWL_INFERENCE_ENDPOINTS_PATH } from '../../common/constants';
import type {
  WebCrawlInferenceEndpoint,
  WebCrawlInferenceEndpointsResponse,
} from '../../common/types';
import type { WebCrawlerServices } from '../types';
import type { WebCrawlHttpError } from './use_web_crawls';
import { getWebCrawlErrorMessage } from './use_web_crawls';

export const WEB_CRAWL_INFERENCE_ENDPOINTS_QUERY_KEY = [PLUGIN_ID, 'inferenceEndpoints'];

/** `endpoints` has the default one first, and is undefined until they're listed */
export const useWebCrawlInferenceEndpoints = (): {
  endpoints?: WebCrawlInferenceEndpoint[];
  errorMessage?: string;
} => {
  const { http } = useKibana<WebCrawlerServices>().services;
  const { data, error } = useQuery<WebCrawlInferenceEndpointsResponse, WebCrawlHttpError>({
    queryKey: WEB_CRAWL_INFERENCE_ENDPOINTS_QUERY_KEY,
    queryFn: () => http.get<WebCrawlInferenceEndpointsResponse>(WEB_CRAWL_INFERENCE_ENDPOINTS_PATH),
    retry: false,
    refetchOnWindowFocus: true,
  });
  return { endpoints: data?.endpoints, errorMessage: getWebCrawlErrorMessage(error) };
};
