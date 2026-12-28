/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useQuery } from '@kbn/react-query';
import { PLUGIN_ID, WEB_CRAWL_INDICES_PATH } from '../../common/constants';
import type { WebCrawlIndicesResponse } from '../../common/types';
import type { WebCrawlerServices } from '../types';
import type { WebCrawlHttpError } from './use_web_crawls';

const NO_INDICES: string[] = [];

/** Empty while loading and when the indices can't be listed. Any index name can still be typed. */
export const useWebCrawlIndices = (): string[] => {
  const { http } = useKibana<WebCrawlerServices>().services;
  const { data } = useQuery<WebCrawlIndicesResponse, WebCrawlHttpError>({
    queryKey: [PLUGIN_ID, 'indices'],
    queryFn: () => http.get<WebCrawlIndicesResponse>(WEB_CRAWL_INDICES_PATH),
    retry: false,
  });
  return data?.indices ?? NO_INDICES;
};
