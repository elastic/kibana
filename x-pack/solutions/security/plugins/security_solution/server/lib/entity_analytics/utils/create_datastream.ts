/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// This file is a copy of x-pack/platform/plugins/shared/alerting/server/alerts_service/lib/create_concrete_write_index.ts
// The original function created an index, while here we create a datastream. If and when responseOps develops first-party code to work with datastreams (https://github.com/elastic/kibana/issues/140403), this file should be removed.

import { get, isEqual } from 'lodash';
import type {
  IndicesSimulateIndexTemplateResponse,
  MappingTypeMapping,
} from '@elastic/elasticsearch/lib/api/types';
import type { Logger, ElasticsearchClient } from '@kbn/core/server';
import { retryTransientEsErrors } from '@kbn/core-elasticsearch-server-utils';

export interface IIndexPatternString {
  template: string;
  alias: string;
}

interface CreateConcreteWriteIndexOpts {
  logger: Logger;
  esClient: ElasticsearchClient;
  totalFieldsLimit: number;
  indexPatterns: IIndexPatternString;
}

interface UpdateIndexMappingsOpts {
  logger: Logger;
  esClient: ElasticsearchClient;
  totalFieldsLimit?: number;
  indices: string[];
}

interface UpdateIndexOpts {
  logger: Logger;
  esClient: ElasticsearchClient;
  totalFieldsLimit?: number;
  index: string;
}

const updateTotalFieldLimitSetting = async ({
  logger,
  esClient,
  totalFieldsLimit,
  index,
}: UpdateIndexOpts) => {
  try {
    await retryTransientEsErrors(
      () =>
        esClient.indices.putSettings({
          index,
          settings: { 'index.mapping.total_fields.limit': totalFieldsLimit },
        }),
      { logger }
    );
  } catch (err) {
    logger.error(
      `Failed to PUT index.mapping.total_fields.limit settings for index ${index}: ${err.message}`
    );
    throw err;
  }
};

export const rolloverDataStream = async ({
  logger,
  esClient,
  dataStreamName,
}: {
  logger: Logger;
  esClient: ElasticsearchClient;
  dataStreamName: string;
}) => {
  logger.info(`Rollover data stream - ${dataStreamName}`);
  try {
    await retryTransientEsErrors(
      () =>
        esClient.indices.rollover({
          alias: dataStreamName,
        }),
      { logger }
    );
    logger.info(`Successfully rolled over data stream - ${dataStreamName}`);
  } catch (err) {
    logger.error(`Failed to rollover data stream - ${dataStreamName}: ${err.message}`);
    throw err;
  }
};

// This will update the mappings of  indices but *not* the settings. This
// is due to the fact settings can be classed as dynamic and static, and static
// updates will fail on an index that isn't closed. New settings *will* be applied as part
// of the ILM policy rollovers. More info: https://github.com/elastic/kibana/pull/113389#issuecomment-940152654
export const updateUnderlyingMapping = async ({ logger, esClient, index }: UpdateIndexOpts) => {
  let simulatedIndexMapping: IndicesSimulateIndexTemplateResponse;
  try {
    simulatedIndexMapping = await retryTransientEsErrors(
      () => esClient.indices.simulateIndexTemplate({ name: index }),
      { logger }
    );
  } catch (err) {
    logger.error(
      `Ignored PUT mappings for index ${index}; error generating simulated mappings: ${err.message}`
    );
    return;
  }

  const simulatedMapping = get(simulatedIndexMapping, ['template', 'mappings']);

  if (simulatedMapping == null) {
    logger.error(`Ignored PUT mappings for index ${index}; simulated mappings were empty`);
    return;
  }

  if (await areMappingsUpToDate({ logger, esClient, index, simulatedMapping })) {
    return;
  }

  try {
    await retryTransientEsErrors(
      () => esClient.indices.putMapping({ index, ...simulatedMapping }),
      { logger }
    );
    logger.info(`Update mappings for ${index}`);
  } catch (err) {
    logger.error(`Failed to PUT mapping for index ${index}: ${err.message}`);
    throw err;
  }
};
// Falls back to `false` when current mappings can't be read, so the caller still PUTs them.
const areMappingsUpToDate = async ({
  logger,
  esClient,
  index,
  simulatedMapping,
}: UpdateIndexOpts & { simulatedMapping: MappingTypeMapping }): Promise<boolean> => {
  try {
    const currentMappings = await retryTransientEsErrors(
      () => esClient.indices.getMapping({ index }),
      { logger }
    );
    const backingIndices = Object.values(currentMappings);
    return (
      backingIndices.length > 0 &&
      backingIndices.every(({ mappings }) => isEqual(mappings, simulatedMapping))
    );
  } catch (err) {
    logger.debug(`Failed to get current mappings for index ${index}: ${err.message}`);
    return false;
  }
};

/**
 * Updates the underlying mapping for any existing concrete indices
 */
export const updateIndexMappings = async ({
  logger,
  esClient,
  totalFieldsLimit,
  indices,
}: UpdateIndexMappingsOpts) => {
  logger.info(`Updating underlying mappings for ${indices.length} indices.`);

  if (totalFieldsLimit) {
    // Update total field limit setting of found indices
    // Other index setting changes are not updated at this time
    await Promise.all(
      indices.map((index) =>
        updateTotalFieldLimitSetting({ logger, esClient, totalFieldsLimit, index })
      )
    );
  }

  // Update mappings of the found indices.
  await Promise.all(indices.map((index) => updateUnderlyingMapping({ logger, esClient, index })));
};

/**
 * Create a data stream
 */
export const createDataStream = async ({
  logger,
  esClient,
  indexPatterns,
  totalFieldsLimit,
}: CreateConcreteWriteIndexOpts) => {
  logger.info(`Creating data stream - ${indexPatterns.alias}`);

  // check if a datastream already exists
  let dataStreams: string[] = [];
  try {
    // Specify both the index pattern for the backing indices and their aliases
    // The alias prevents the request from finding other namespaces that could match the -* pattern
    const response = await retryTransientEsErrors(
      () => esClient.indices.getDataStream({ name: indexPatterns.alias, expand_wildcards: 'all' }),
      { logger }
    );

    dataStreams = response.data_streams.map((dataStream) => dataStream.name);

    logger.debug(
      () =>
        `Found ${dataStreams.length} concrete indices for ${indexPatterns.alias} - ${JSON.stringify(
          dataStreams
        )}`
    );
  } catch (error) {
    // 404 is expected if no datastream have been created
    if (error.statusCode !== 404) {
      logger.error(
        `Error fetching concrete indices for ${indexPatterns.alias} pattern - ${
          (error as Error).message
        }`
      );
      throw error;
    }
  }

  const dataStreamsExist = dataStreams.length > 0;

  // if a concrete write datastream already exists, update the underlying mapping
  if (dataStreams.length > 0) {
    await updateIndexMappings({ logger, esClient, totalFieldsLimit, indices: dataStreams });
  }

  // check if a concrete write datastream already exists
  if (!dataStreamsExist) {
    try {
      await retryTransientEsErrors(
        () =>
          esClient.indices.createDataStream({
            name: indexPatterns.alias,
          }),
        { logger }
      );
    } catch (error: unknown) {
      const err = error as { meta?: { body?: { error?: { type?: string } } } };
      if (
        err?.meta?.body?.error?.type === 'resource_already_exists_exception' ||
        err?.meta?.body?.error?.type === 'illegal_state_exception'
      ) {
        logger.debug(
          `Datastream ${indexPatterns.alias} creation skipped (${err?.meta?.body?.error?.type}): ${
            (error as Error).message
          }`
        );
      } else {
        logger.error(`Error creating datastream - ${(error as Error).message}`);
        throw error;
      }
    }
  }
};
