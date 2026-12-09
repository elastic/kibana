/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceConnector } from '@kbn/inference-common';
import type { CiModel } from '../../common/ci_runs/ci_runs';

const CHAT_COMPLETION_TASK_TYPE = 'chat_completion';

/** Same normalization as `normalizeBuildkiteKey` in `.buildkite/pipelines/evals/eval_pipeline.ts`. */
const toConnectorSlug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Maps this Kibana's EIS chat connectors to the model groups CI understands. CI discovers EIS
 * models by their `model_id` (see `discover_eis_models.ts`) and names them `eis/<model_id>`.
 */
export const toCiModels = (connectors: InferenceConnector[]): CiModel[] => {
  const models = new Map<string, CiModel>();

  for (const { isEis, name, config } of connectors) {
    const modelId: unknown = config?.providerConfig?.model_id;
    if (!isEis || config?.taskType !== CHAT_COMPLETION_TASK_TYPE || typeof modelId !== 'string') {
      continue;
    }
    const modelGroup = `eis/${modelId}`;
    if (!models.has(modelGroup)) {
      models.set(modelGroup, {
        name,
        model_group: modelGroup,
        connector_id: `eis-${toConnectorSlug(modelId)}`,
      });
    }
  }

  return Array.from(models.values()).sort((a, b) => a.name.localeCompare(b.name));
};
