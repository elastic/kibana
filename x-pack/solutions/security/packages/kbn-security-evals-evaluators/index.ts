/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { esqlCompileEvaluator } from './src/esql_compile';
import { indexResolvesEvaluator } from './src/index_resolves';
import { skillPiiEvaluator } from './src/skill_pii';
import { skillPromptInjectionEvaluator } from './src/skill_prompt_injection';
import { skillSecretScannerEvaluator } from './src/skill_secret_scanner';

/**
 * The evaluators Security Solution registers with the evals plugin during setup.
 */
export const securityEvaluators: readonly RegisteredEvaluatorDefinition[] = [
  skillSecretScannerEvaluator,
  skillPromptInjectionEvaluator,
  skillPiiEvaluator,
  esqlCompileEvaluator,
  indexResolvesEvaluator,
];
