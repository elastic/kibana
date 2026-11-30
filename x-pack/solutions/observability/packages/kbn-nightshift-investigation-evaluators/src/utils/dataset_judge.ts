/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Prompt } from '@kbn/inference-common';
import type { EvaluatorResult, RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import type { DatasetJudgeExample } from './investigation_types';

export type InvokeDatasetJudge = <T>(
  name: string,
  prompt: Prompt,
  input: Record<string, unknown>,
  tool?: string
) => Promise<T>;

export interface DatasetJudge {
  name: string;
  kind: 'LLM';
  direction: RegisteredEvaluatorDefinition['direction'];
  evaluate(example: DatasetJudgeExample): Promise<Omit<EvaluatorResult['scores'][number], 'name'>>;
}
