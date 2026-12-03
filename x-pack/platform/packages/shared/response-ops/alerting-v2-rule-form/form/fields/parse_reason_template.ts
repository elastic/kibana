/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createWorkflowLiquidEngine } from '@kbn/workflows';

type LiquidEngine = ReturnType<typeof createWorkflowLiquidEngine>;

export type ReasonTemplateParseResult = { valid: true } | { valid: false; message: string };

let engine: LiquidEngine | undefined;

// Same parsing options as the executor's engine (`reason_template.ts` in the alerting_v2 server):
// `strictFilters` makes an unknown filter fail when the template is parsed, and variables are not
// strict because a missing one renders as an empty string by design. Keep both in sync.
const getEngine = (): LiquidEngine => {
  engine ??= createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
  return engine;
};

/**
 * Checks that a reason template parses the way the executor parses it, so the form rejects what the
 * server would. On failure the message is the engine's own, which includes the line and column.
 * Variables are not checked.
 */
export const parseReasonTemplate = (template: string): ReasonTemplateParseResult => {
  try {
    getEngine().parse(template);
    return { valid: true };
  } catch (error) {
    return { valid: false, message: error instanceof Error ? error.message : String(error) };
  }
};
