/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { ELASTICSEARCH_URL_PLACEHOLDER } from './constants';

/** The Elasticsearch endpoint to show in snippets, or a placeholder when the deployment does not report one. */
export const useSnippetElasticsearchUrl = (): string => {
  const { url } = useElasticsearchUrl();
  return url ?? ELASTICSEARCH_URL_PLACEHOLDER;
};
