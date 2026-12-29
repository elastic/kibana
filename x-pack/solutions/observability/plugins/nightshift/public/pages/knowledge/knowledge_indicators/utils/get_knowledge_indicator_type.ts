/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeIndicator } from '@kbn/nightshift-ai';

export const MATCH_QUERY_TYPE = 'match_query';

export const getKnowledgeIndicatorType = (ki: KnowledgeIndicator): string =>
  ki.kind === 'feature' ? ki.feature.type : MATCH_QUERY_TYPE;
