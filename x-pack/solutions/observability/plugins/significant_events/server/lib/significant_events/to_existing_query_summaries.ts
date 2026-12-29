/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExistingQuerySummary } from '@kbn/nightshift-ai';
import type { QueryLink } from '@kbn/significant-events-schema';
import { isFilterOnlyQuery } from '@kbn/streams-schema';

/** The stored queries shown to query generation; one that can never be rule-backed is left out so it is not taken as coverage. */
export const toExistingQuerySummaries = (links: QueryLink[]): ExistingQuerySummary[] =>
  links
    .filter(({ query }) => isFilterOnlyQuery(query.esql.query))
    .map(({ query }) => ({
      id: query.id,
      title: query.title,
      severity_score: query.severity_score,
      description: query.description,
      esql: query.esql.query,
    }));
