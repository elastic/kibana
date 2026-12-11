/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { API_KEY_PLACEHOLDER, ELASTICSEARCH_URL_PLACEHOLDER } from '../wizards/constants';
import { useElasticsearchUrl } from './use_elasticsearch_url';

/** The `.env` lines for the demo, using the deployment's endpoint when cloud reports one. */
export const useEnvSnippet = (): string => {
  const { url } = useElasticsearchUrl();

  return [
    `ELASTICSEARCH_URL=${url ?? ELASTICSEARCH_URL_PLACEHOLDER}`,
    `ELASTICSEARCH_API_KEY=${API_KEY_PLACEHOLDER}`,
  ].join('\n');
};
