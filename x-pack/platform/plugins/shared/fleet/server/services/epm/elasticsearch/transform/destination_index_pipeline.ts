/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';

import { retryTransientEsErrors } from '../retry';

const DEFAULT_PIPELINE_SETTING = 'index.default_pipeline';

/**
 * Repairs an existing transform destination index whose `index.default_pipeline` is an empty
 * string, which earlier package uninstalls left behind and which makes every transform write fail.
 */
export const repairDestinationIndexDefaultPipeline = async ({
  esClient,
  logger,
  index,
  pipeline,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
  index: string;
  pipeline?: string;
}): Promise<void> => {
  try {
    const response = await retryTransientEsErrors(
      () =>
        esClient.indices.getSettings(
          { index, name: DEFAULT_PIPELINE_SETTING, flat_settings: true },
          { ignore: [404] }
        ),
      { logger }
    );

    // Only an exact match on the index name counts, so a wildcard, alias or list in `dest.index`
    // never touches other indices. Any value other than an empty string is left as it is.
    if (response?.[index]?.settings?.[DEFAULT_PIPELINE_SETTING] !== '') {
      return;
    }

    logger.debug(
      `Resetting empty ${DEFAULT_PIPELINE_SETTING} on transform destination index ${index}`
    );
    await retryTransientEsErrors(
      () =>
        esClient.indices.putSettings({
          index,
          settings: { [DEFAULT_PIPELINE_SETTING]: pipeline ?? null },
        }),
      { logger }
    );
  } catch (err) {
    // Not fatal: the transform is still installed, and the setting can be fixed by hand.
    logger.debug(
      `Could not repair ${DEFAULT_PIPELINE_SETTING} on transform destination index ${index}: ${err}`
    );
  }
};
