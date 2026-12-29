/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { defaultInferenceEndpoints } from '@kbn/inference-common';

export const ensureInferenceDeployed = async ({
  client,
  inferenceId,
  signal,
}: {
  client: ElasticsearchClient;
  inferenceId?: string;
  signal?: AbortSignal;
}) => {
  if (!inferenceId) return;
  await client.inference.inference(
    {
      inference_id: inferenceId,
      input: 'I just want to call the API to force the model to download and allocate',
      timeout: '5m',
    },
    { requestTimeout: 10 * 60 * 1000, signal }
  );
};

export const ensureDefaultElserDeployed = async ({
  client,
  signal,
}: {
  client: ElasticsearchClient;
  signal?: AbortSignal;
}) => {
  await ensureInferenceDeployed({
    client,
    signal,
    inferenceId: defaultInferenceEndpoints.ELSER,
  });
};
