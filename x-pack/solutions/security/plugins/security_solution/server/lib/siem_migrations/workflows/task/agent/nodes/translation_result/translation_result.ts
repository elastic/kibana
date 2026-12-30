/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getTranslationResult } from '../../helpers/translation_result';
import type { GraphNode } from '../../types';

export const getTranslationResultNode = (): GraphNode => {
  const translationResult = getTranslationResult({});
  return async (state) =>
    translationResult({
      originalWorkflow: state.original_workflow,
      unsupportedReasons: state.unsupported_reasons,
      generatedWorkflow: state.generated_workflow,
      fidelityReport: state.fidelity_report,
    });
};
