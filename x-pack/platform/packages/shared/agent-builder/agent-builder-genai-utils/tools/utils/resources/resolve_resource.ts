/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IndicesGetDataStreamResponse,
  IndicesResolveIndexResponse,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isNotFoundError, isResponseError } from '@kbn/es-errors';
import { EsResourceType } from '@kbn/agent-builder-common';
import type { MappingField } from '../mappings';
import { flattenMapping, getIndexMappings } from '../mappings';
import { fetchFieldCaps, processFieldCapsResponse } from '../field_caps';
import { isCcsTarget, getFieldsFromFieldCaps } from '../ccs';
import { listDatasets, getDatasetFields } from '../datasets';
import { listViews, getViewFields } from '../views';

export interface ResolveResourceResponse {
  /** name of the resource */
  name: string;
  /** type of the resource*/
  type: EsResourceType;
  /** list of fields */
  fields: MappingField[];
  /** description from the meta, if available */
  description?: string;
  /** Stored ES|QL query when the resource is a view. */
  query?: string;
  /** whether the resource is a TSDB resource (any field has tsDimension or tsMetric) */
  isTsdb: boolean;
  /** Dataset settings (partition_spec, format, etc.) when the resource is an external dataset. */
  datasetSettings?: import('../datasets').DatasetSettings;
  /** Dataset resource URI (e.g. `s3://bucket/path`) when the resource is an external dataset. */
  datasetResource?: string;
}

/**
 * Heuristic TSDB detection from field markers. Used as a fallback for resources where
 * we can't query an authoritative source per call: aliases, multi-target patterns, and
 * CCS / cross-project targets.
 */
export const deriveIsTsdb = (fields: MappingField[]): boolean => {
  return fields.some((f) => f.tsDimension === true || f.tsMetric != null);
};

/**
 * Fetches index settings as a flat key/value object. Returns the raw typed response so
 * callers can read whichever setting(s) they need (`index.mode`, `index.lifecycle.name`, ...).
 */
const getIndexSettings = async ({
  indexName,
  esClient,
}: {
  indexName: string;
  esClient: ElasticsearchClient;
}) => {
  return esClient.indices.getSettings({
    index: indexName,
    flat_settings: true,
  });
};

/**
 * Fetches a data stream definition. Returns the raw typed response so callers can read
 * whichever property they need (`indices[].index_mode`, `generation`, `lifecycle`, ...).
 *
 * All backing indices of a single data stream share `index.mode` (it's inherited from the
 * index template at every rollover), so a single backing-index entry is enough to decide
 * the mode of the stream.
 */
const getDataStream = async ({
  datastreamName,
  esClient,
}: {
  datastreamName: string;
  esClient: ElasticsearchClient;
}) => {
  return esClient.indices.getDataStream({ name: datastreamName });
};

/**
 * Returns true when the data stream is a time-series data stream
 * (i.e. its backing indices run in `index.mode: time_series`).
 */
const isTimeseriesDataStream = (definition: IndicesGetDataStreamResponse): boolean => {
  return definition.data_streams[0]?.indices?.[0]?.index_mode === 'time_series';
};
/**
 * Retrieve the field list and other relevant info from the given resource name (index, alias or datastream)
 * Note: this can target a single resource, the resource name must not be a pattern.
 */
export const resolveResource = async ({
  resourceName,
  esClient,
  includeFrozen = false,
}: {
  resourceName: string;
  esClient: ElasticsearchClient;
  includeFrozen?: boolean;
}): Promise<ResolveResourceResponse> => {
  if (resourceName.includes(',') || resourceName.includes('*')) {
    throw new Error(
      `Tried to resolve resource for multiple resources using pattern ${resourceName}`
    );
  }

  let resolveRes: IndicesResolveIndexResponse;
  try {
    resolveRes = await esClient.indices.resolveIndex({
      name: [resourceName],
      allow_no_indices: false,
    });
  } catch (e) {
    if (isNotFoundError(e)) {
      throw new Error(`No resource found for '${resourceName}'`);
    }
    throw e;
  }

  const resourceCount =
    resolveRes.indices.length + resolveRes.aliases.length + resolveRes.data_streams.length;

  if (resourceCount !== 1) {
    throw new Error(`Found multiple targets when trying to resolve resource for ${resourceName}`);
  }

  return resolveSingleResource({ resourceName, resolveRes, esClient, includeFrozen });
};

/**
 * Resolves a single ES|QL view by name, or undefined when none matches. Views are invisible to
 * `_resolve/index`/`_field_caps`, so they're looked up via `GET _query/view` and their output
 * columns introspected with `FROM <name> | LIMIT 0`.
 */
const tryResolveView = async ({
  resourceName,
  esClient,
}: {
  resourceName: string;
  esClient: ElasticsearchClient;
}): Promise<ResolveResourceResponse | undefined> => {
  if (resourceName.includes(',') || resourceName.includes('*')) {
    return undefined;
  }
  const views = await listViews({ esClient });
  const view = views.find((candidate) => candidate.name === resourceName);
  if (!view) {
    return undefined;
  }
  const fields = await getViewFields({ name: resourceName, esClient });
  return {
    name: resourceName,
    type: EsResourceType.view,
    fields,
    ...(view.description ? { description: view.description } : {}),
    query: view.query,
    isTsdb: false,
  };
};

/**
 * Resolves a single external ES|QL dataset by name, or undefined when none matches. Datasets are
 * invisible to `_resolve/index`/`_field_caps`, so they're looked up via `_query/dataset` and their
 * fields introspected with `FROM <name> | LIMIT 0`.
 */
const tryResolveDataset = async ({
  resourceName,
  esClient,
}: {
  resourceName: string;
  esClient: ElasticsearchClient;
}): Promise<ResolveResourceResponse | undefined> => {
  if (resourceName.includes(',') || resourceName.includes('*')) {
    return undefined;
  }
  const datasets = await listDatasets({ esClient });
  const matchingDataset = datasets.find((dataset) => dataset.name === resourceName);
  if (!matchingDataset) {
    return undefined;
  }
  const fields = await getDatasetFields({ name: resourceName, esClient });
  return {
    name: resourceName,
    type: EsResourceType.dataset,
    fields,
    isTsdb: false,
    ...(matchingDataset.settings ? { datasetSettings: matchingDataset.settings } : {}),
    ...(matchingDataset.resource ? { datasetResource: matchingDataset.resource } : {}),
  };
};

const EMPTY_RESOLVE_RESPONSE: IndicesResolveIndexResponse = {
  indices: [],
  aliases: [],
  data_streams: [],
};

/**
 * Retrieve resource metadata for ES|QL generation.
 * Supports index patterns and comma-separated targets by using field_caps
 * when multiple resources are resolved. Multi-target results use {@link EsResourceType.indexPattern}.
 * When `includeViews` is true, a name that resolves to no index falls back to an ES|QL view.
 * When `includeDatasets` is true, a name that resolves to no index falls back to an external ES|QL dataset.
 * With `projectRouting`, sources resolve in the routed projects, and fields always come from
 * field caps: the mapping, settings and data stream APIs only see the origin project.
 */
export const resolveResourceForEsql = async ({
  resourceName,
  esClient,
  includeDatasets = false,
  includeViews = false,
  includeFrozen = false,
  projectRouting,
}: {
  resourceName: string;
  esClient: ElasticsearchClient;
  includeDatasets?: boolean;
  includeViews?: boolean;
  includeFrozen?: boolean;
  /** CPS project routing, e.g. the `SET project_routing` of the query being edited. */
  projectRouting?: string;
}): Promise<ResolveResourceResponse> => {
  if (isCcsTarget(resourceName)) {
    const fields = await getFieldsFromFieldCaps({
      resource: resourceName,
      esClient,
      includeFrozen,
      projectRouting,
    });
    return {
      name: resourceName,
      type: EsResourceType.indexPattern,
      fields,
      isTsdb: deriveIsTsdb(fields),
    };
  }

  let resolveRes: IndicesResolveIndexResponse;
  try {
    resolveRes = await esClient.indices.resolveIndex({
      name: [resourceName],
      allow_no_indices: false,
      expand_wildcards: ['all'],
      ...(projectRouting ? { project_routing: projectRouting } : {}),
    });
  } catch (e) {
    if (!isNotFoundError(e)) {
      throw e;
    }
    resolveRes = EMPTY_RESOLVE_RESPONSE;
  }

  const resourceCount =
    resolveRes.indices.length + resolveRes.aliases.length + resolveRes.data_streams.length;

  if (resourceCount === 0) {
    if (includeViews) {
      const view = await tryResolveView({ resourceName, esClient });
      if (view) {
        return view;
      }
    }
    if (includeDatasets) {
      const dataset = await tryResolveDataset({ resourceName, esClient });
      if (dataset) {
        return dataset;
      }
    }
    throw new Error(`No resource found for '${resourceName}'`);
  }

  if (resourceCount === 1 && !projectRouting) {
    try {
      return await resolveSingleResource({ resourceName, resolveRes, esClient, includeFrozen });
    } catch (e) {
      // The mapping, settings and data stream APIs used for a single target need
      // `view_index_metadata`. A caller with only `read` can still query the target,
      // so fall through to _field_caps, which needs `read`.
      if (!isResponseError(e) || e.statusCode !== 403) {
        throw e;
      }
    }
  }

  const fieldCapRes = await fetchFieldCaps({
    index: resourceName,
    esClient,
    includeFrozen,
    projectRouting,
  });
  const { fields } = processFieldCapsResponse(fieldCapRes);

  return {
    name: resourceName,
    type: EsResourceType.indexPattern,
    fields,
    isTsdb: deriveIsTsdb(fields),
  };
};

const resolveSingleResource = async ({
  resourceName,
  resolveRes,
  esClient,
  includeFrozen = false,
}: {
  resourceName: string;
  resolveRes: IndicesResolveIndexResponse;
  esClient: ElasticsearchClient;
  includeFrozen?: boolean;
}): Promise<ResolveResourceResponse> => {
  // target is an index
  if (resolveRes.indices.length > 0) {
    const indexName = resolveRes.indices[0].name;

    // CCS fallback: the _mapping API does not support remote indices,
    // so we use the CCS-compatible _field_caps API instead.
    // Trade-off: _meta.description is not available via _field_caps.
    if (isCcsTarget(resourceName)) {
      const fields = await getFieldsFromFieldCaps({ resource: indexName, esClient, includeFrozen });
      return {
        name: resourceName,
        type: EsResourceType.index,
        fields,
        isTsdb: deriveIsTsdb(fields),
      };
    }

    const [mappingRes, settingsRes] = await Promise.all([
      getIndexMappings({ indices: [indexName], esClient, cleanup: true }),
      getIndexSettings({ indexName, esClient }),
    ]);
    const mappings = mappingRes[indexName].mappings;
    const fields = flattenMapping(mappings);
    const isTsdb = settingsRes[indexName]?.settings?.['index.mode'] === 'time_series';
    return {
      name: resourceName,
      type: EsResourceType.index,
      fields,
      description: mappings._meta?.description,
      isTsdb,
    };
  }
  // target is a datastream
  if (resolveRes.data_streams.length > 0) {
    const datastream = resolveRes.data_streams[0].name;

    // CCS fallback: _data_stream APIs (both /_mappings and the data stream definition)
    // do not support remote data streams, so we use the CCS-compatible _field_caps API
    // and fall back to the heuristic isTsdb check.
    // Trade-off: _meta.description is not available via _field_caps.
    if (isCcsTarget(resourceName)) {
      const fields = await getFieldsFromFieldCaps({
        resource: datastream,
        esClient,
        includeFrozen,
      });
      return {
        name: resourceName,
        type: EsResourceType.dataStream,
        fields,
        isTsdb: deriveIsTsdb(fields),
      };
    }

    const [fields, dataStreamRes] = await Promise.all([
      getFieldsFromFieldCaps({ resource: datastream, esClient, includeFrozen }),
      getDataStream({ datastreamName: datastream, esClient }),
    ]);
    return {
      name: resourceName,
      type: EsResourceType.dataStream,
      fields,
      isTsdb: isTimeseriesDataStream(dataStreamRes),
    };
  }
  // target is an alias
  if (resolveRes.aliases.length > 0) {
    const alias = resolveRes.aliases[0].name;

    const fieldCapRes = await fetchFieldCaps({ index: alias, esClient, includeFrozen });

    const { fields } = processFieldCapsResponse(fieldCapRes);

    return {
      name: resourceName,
      type: EsResourceType.alias,
      fields,
      isTsdb: deriveIsTsdb(fields),
    };
  }

  throw new Error(`No resource found for pattern ${resourceName}`);
};
