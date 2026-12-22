/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { EsResourceType } from '@kbn/agent-builder-common';
import type { MappingFieldWithStats } from '../sampling';
import { getSampleDocs, createStatsFromSamples, combineFieldsWithStats } from '../sampling';
import type { ResolveResourceResponse } from './resolve_resource';
import { resolveResourceForEsql } from './resolve_resource';

export type ResolvedResourceWithSampling = Omit<ResolveResourceResponse, 'fields'> & {
  fields: MappingFieldWithStats[];
};

/**
 * Resolve an ES|QL target and generate field stats based on sampling.
 * `resolve` replaces the default resolution, e.g. with a resource the caller already resolved.
 */
export const resolveResourceForEsqlWithSamplingStats = async ({
  resourceName,
  esClient,
  samplingSize,
  includeDatasets = false,
  includeViews = false,
  includeFrozen = false,
  projectRouting,
  resolve,
}: {
  resourceName: string;
  esClient: ElasticsearchClient;
  samplingSize?: number;
  includeDatasets?: boolean;
  includeViews?: boolean;
  includeFrozen?: boolean;
  /** CPS project routing for resolution and sampling. */
  projectRouting?: string;
  resolve?: (resourceName: string) => Promise<ResolveResourceResponse>;
}) => {
  const resource = resolve
    ? await resolve(resourceName)
    : await resolveResourceForEsql({
        resourceName,
        esClient,
        includeDatasets,
        includeViews,
        includeFrozen,
        projectRouting,
      });
  // datasets and views are not searchable via `_search`, so skip sampling entirely for them
  const stats =
    resource.type === EsResourceType.dataset || resource.type === EsResourceType.view
      ? createStatsFromSamples({ samples: [] })
      : await getSampleDocs({
          esClient,
          index: resourceName,
          size: samplingSize,
          includeFrozen,
          projectRouting,
        })
          .then(({ samples }) => createStatsFromSamples({ samples }))
          .catch(() => createStatsFromSamples({ samples: [] }));

  const combinedFields = combineFieldsWithStats({ fields: resource.fields, stats });

  return {
    ...resource,
    fields: combinedFields,
  };
};
