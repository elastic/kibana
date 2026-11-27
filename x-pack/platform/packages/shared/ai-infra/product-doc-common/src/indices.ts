/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isImpliedDefaultElserInferenceId } from './is_default_inference_endpoint';
import { validateInferenceId } from './inference_id';
import type { ProductName } from './product';

/**
 * Returns the index name suffix for an inference ID, or an empty string for the implied default
 * ELSER endpoint. The id is validated before the implied-default check, because that check is a
 * substring match on `elser` that would otherwise let a malformed ELSER-like id (e.g. `elser,x`)
 * skip validation and silently resolve to the default index.
 */
const getInferenceIdSuffix = (inferenceId?: string): string => {
  if (inferenceId === undefined) {
    return '';
  }
  const error = validateInferenceId(inferenceId);
  if (error) {
    throw new Error(error);
  }
  if (isImpliedDefaultElserInferenceId(inferenceId)) {
    return '';
  }
  return `-${inferenceId}`;
};

export const productDocIndexPrefix = '.kibana_ai_product_doc';
export const productDocIndexPattern = `${productDocIndexPrefix}_*`;

export const getProductDocIndexName = (productName: ProductName, inferenceId?: string): string => {
  return `${productDocIndexPrefix}_${productName.toLowerCase()}${getInferenceIdSuffix(
    inferenceId
  )}`;
};
