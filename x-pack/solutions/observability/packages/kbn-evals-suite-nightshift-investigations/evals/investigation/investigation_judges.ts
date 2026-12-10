/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getOfflineDatasetJudges } from '@kbn/nightshift-investigation-evaluators';
import {
  getModelFactory,
  invokeJudge,
  type InvestigationEvaluator,
  type JudgeDeps,
} from './judges/invoke_judge';

export const createInvestigationJudges = async (
  deps: JudgeDeps
): Promise<InvestigationEvaluator[]> => {
  const judges = await getOfflineDatasetJudges((name, prompt, input) =>
    invokeJudge(deps, name, prompt, input)
  );
  return judges.map((judge) => ({
    ...judge,
    getModel: getModelFactory(deps.evaluationConnector),
  }));
};
