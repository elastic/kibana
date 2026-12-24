/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EisInferenceEndpointMetadata } from '@kbn/inference-common';

/**
 * Returns false only when the model lists its properties and `multimodal` is not one of them.
 * Models without this metadata (custom connectors, non-EIS endpoints) are assumed to read images.
 */
export const supportsImageInput = (metadata: EisInferenceEndpointMetadata | undefined): boolean => {
  const properties = metadata?.heuristics?.properties;
  if (!Array.isArray(properties)) return true;
  return properties.includes('multimodal');
};
