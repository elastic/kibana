/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { CoreStart, useService } from '@kbn/core-di-browser';
import { buildExternalSourceWebhookUrl } from '../lib/external_sources/build_external_source_webhook_url';
import type { ExternalSourceListItem } from './use_fetch_external_sources';

/** Returns a function that builds the webhook URL of an external source in the current space. */
export const useGetExternalSourceWebhookUrl = () => {
  const { basePath } = useService(CoreStart('http'));

  return useCallback(
    ({ type, connectorId }: Pick<ExternalSourceListItem, 'type' | 'connectorId'>): string =>
      buildExternalSourceWebhookUrl({
        basePath,
        origin: window.location.origin,
        type,
        connectorId,
      }),
    [basePath]
  );
};
