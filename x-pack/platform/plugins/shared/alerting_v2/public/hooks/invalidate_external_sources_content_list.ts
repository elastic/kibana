/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { contentListKeys, contentListQueryClient } from '@kbn/content-list-provider';
import { EXTERNAL_SOURCES_CONTENT_LIST_ID } from '../constants';

/**
 * Invalidates the external sources list. `ContentListProvider` caches the list in its own
 * `QueryClient`, which `useQueryClient()` in a mutation hook does not reach.
 */
export const invalidateExternalSourcesContentList = (): Promise<void> =>
  contentListQueryClient.invalidateQueries({
    queryKey: contentListKeys.all(EXTERNAL_SOURCES_CONTENT_LIST_ID),
  });
