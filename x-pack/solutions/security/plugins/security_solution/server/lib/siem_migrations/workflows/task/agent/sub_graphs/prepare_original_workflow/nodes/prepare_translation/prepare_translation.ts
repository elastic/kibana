/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPrepareTranslation } from '../../helpers/prepare_translation';
import type { PrepareOriginalWorkflowNode } from '../../../../types';

export const getPrepareTranslationNode = (): PrepareOriginalWorkflowNode => {
  const prepareTranslation = getPrepareTranslation({});
  return async (state) => prepareTranslation({ original_workflow: state.original_workflow });
};
