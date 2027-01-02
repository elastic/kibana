/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import {
  AGENTIC_INVESTIGATIONS_API_VERSION,
  INVESTIGATIONS_SEVERITY_BUCKETS_URL,
  type InvestigationMetadataStatus,
  type InvestigationSeverityBucketsResponse,
  type InvestigationSeverityFilterValue,
  type SeverityBucketsQueryInput,
} from '../../../common';
import { MIN_SEVERITY_BUCKET_SECONDS } from '../../../common/investigations/constants';
import { investigationQueryKeys } from '../query_keys';

/** The investigations table filters the heatmap counts. */
export interface InvestigationsHeatmapFilters {
  query: string;
  statuses: InvestigationMetadataStatus[];
  severities: InvestigationSeverityFilterValue[];
  assignees: string[];
  entity?: string;
  createdAfter: string;
  createdBefore: string;
}

/** Maps the table filters to a severity buckets query with at most `columns` buckets. */
export const toSeverityBucketsQuery = (
  {
    query,
    statuses,
    severities,
    assignees,
    entity,
    createdAfter,
    createdBefore,
  }: InvestigationsHeatmapFilters,
  columns: number
) => {
  const rangeSeconds = (Date.parse(createdBefore) - Date.parse(createdAfter)) / 1000;

  return {
    created_after: createdAfter,
    created_before: createdBefore,
    bucket_size_seconds: Math.max(MIN_SEVERITY_BUCKET_SECONDS, Math.ceil(rangeSeconds / columns)),
    ...(query ? { query } : {}),
    ...(statuses.length ? { status: statuses } : {}),
    ...(severities.length ? { severity: severities } : {}),
    ...(assignees.length ? { assignee: assignees } : {}),
    ...(entity ? { entity } : {}),
  } satisfies SeverityBucketsQueryInput;
};

export const useSeverityBuckets = (filters: InvestigationsHeatmapFilters, columns: number) => {
  const {
    services: { http },
  } = useKibana<CoreStart>();

  return useQuery({
    queryKey: investigationQueryKeys.severityBuckets(filters, columns),
    enabled: columns > 0,
    queryFn: ({ signal }) =>
      http.get<InvestigationSeverityBucketsResponse>(INVESTIGATIONS_SEVERITY_BUCKETS_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        signal,
        query: toSeverityBucketsQuery(filters, columns),
      }),
  });
};
