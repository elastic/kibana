/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { INTENT_SEEDS, SEED_VERSION, seedId } from './seeds';

// Under `.kibana*`, where Kibana's internal user may create indices; hidden, so the dot prefix
// is allowed.
export const INTENT_EXAMPLES_INDEX = '.kibana-nightshift-intent-examples';

const RETRY_AFTER_MS = 5 * 60 * 1000;

export interface IntentExamplesIndex {
  /**
   * Creates and seeds the index on first use. Resolves to whether the index can be searched;
   * after a failure it resolves to false without retrying for a few minutes.
   */
  ensure: () => Promise<boolean>;
}

export const createIntentExamplesIndex = ({
  getEsClient,
  inferenceId,
  logger,
  now = Date.now,
}: {
  getEsClient: () => ElasticsearchClient;
  inferenceId: string;
  logger: Logger;
  now?: () => number;
}): IntentExamplesIndex => {
  let ready = false;
  let pending: Promise<boolean> | undefined;
  let failedAt: number | undefined;
  let hasLoggedFailure = false;

  const seed = async () => {
    const esClient = getEsClient();
    await recreateOnInferenceIdChange(esClient, inferenceId);
    await createIndexIfMissing(esClient, inferenceId);

    const { count } = await esClient.count({
      index: INTENT_EXAMPLES_INDEX,
      query: { term: { seed_version: SEED_VERSION } },
    });
    if (count < INTENT_SEEDS.length) {
      const response = await esClient.bulk({
        refresh: 'wait_for',
        operations: INTENT_SEEDS.flatMap((example) => [
          { index: { _index: INTENT_EXAMPLES_INDEX, _id: seedId(example) } },
          { text: example.text, intent: example.intent, seed_version: SEED_VERSION },
        ]),
      });
      if (response.errors) {
        const reason = response.items.find((item) => item.index?.error)?.index?.error?.reason;
        throw new Error(`Seeding intent examples failed: ${reason ?? 'unknown error'}`);
      }
    }

    // Replaced seeds keep their old version; several nodes deleting them at once is harmless.
    await esClient.deleteByQuery({
      index: INTENT_EXAMPLES_INDEX,
      query: { bool: { must_not: { term: { seed_version: SEED_VERSION } } } },
      conflicts: 'proceed',
      refresh: true,
    });
  };

  const ensure = (): Promise<boolean> => {
    if (ready) {
      return Promise.resolve(true);
    }
    if (pending) {
      return pending;
    }
    if (failedAt !== undefined && now() - failedAt < RETRY_AFTER_MS) {
      return Promise.resolve(false);
    }
    pending = seed()
      .then(
        () => {
          ready = true;
          return true;
        },
        (error: Error) => {
          failedAt = now();
          const message = `Intent examples index unavailable, the vector decider abstains: ${error.message}`;
          if (hasLoggedFailure) {
            logger.debug(message);
          } else {
            logger.warn(message);
            hasLoggedFailure = true;
          }
          return false;
        }
      )
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  return { ensure };
};

// A `semantic_text` field's inference endpoint can't change in place.
const recreateOnInferenceIdChange = async (esClient: ElasticsearchClient, inferenceId: string) => {
  const exists = await esClient.indices.exists({ index: INTENT_EXAMPLES_INDEX });
  if (!exists) {
    return;
  }
  const mappings = await esClient.indices.getMapping({ index: INTENT_EXAMPLES_INDEX });
  const textField = mappings[INTENT_EXAMPLES_INDEX]?.mappings.properties?.text;
  const currentInferenceId =
    textField && 'inference_id' in textField ? textField.inference_id : undefined;
  if (currentInferenceId === inferenceId) {
    return;
  }
  await esClient.indices.delete({ index: INTENT_EXAMPLES_INDEX, ignore_unavailable: true });
};

const createIndexIfMissing = async (esClient: ElasticsearchClient, inferenceId: string) => {
  try {
    await esClient.indices.create({
      index: INTENT_EXAMPLES_INDEX,
      settings: { hidden: true, number_of_shards: 1, auto_expand_replicas: '0-1' },
      mappings: {
        dynamic: false,
        properties: {
          text: { type: 'semantic_text', inference_id: inferenceId },
          intent: { type: 'keyword' },
          seed_version: { type: 'keyword' },
        },
      },
    });
  } catch (error) {
    if (isResponseError(error) && error.body?.error?.type === 'resource_already_exists_exception') {
      return;
    }
    throw error;
  }
};
