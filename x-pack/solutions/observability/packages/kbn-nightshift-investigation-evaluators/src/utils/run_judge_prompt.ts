/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Prompt } from '@kbn/inference-common';
import type { z } from '@kbn/zod/v4';

export type RunJudgePrompt = <TOutput>(args: {
  prompt: Prompt;
  input: Record<string, unknown>;
  toolName: string;
  outputSchema: z.ZodType<TOutput>;
}) => Promise<TOutput>;
