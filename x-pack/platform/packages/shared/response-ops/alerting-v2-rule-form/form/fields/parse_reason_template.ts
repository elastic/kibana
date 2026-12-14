/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { createWorkflowLiquidEngine } from '@kbn/workflows';

type LiquidEngine = ReturnType<typeof createWorkflowLiquidEngine>;

/** Character offsets, in the template, of the part the engine failed to parse. */
export interface ReasonTemplateErrorRange {
  begin: number;
  end: number;
}

export type ReasonTemplateParseResult =
  | { valid: true }
  | { valid: false; message: string; range?: ReasonTemplateErrorRange };

let engine: LiquidEngine | undefined;

// Same parsing options as the executor's engine (`reason_template.ts` in the alerting_v2 server):
// `strictFilters` makes an unknown filter fail when the template is parsed, and variables are not
// strict because a missing one renders as an empty string by design. Keep both in sync.
const getEngine = (): LiquidEngine => {
  engine ??= createWorkflowLiquidEngine({ strictFilters: true, strictVariables: false });
  return engine;
};

// The engine's parse errors carry the token that failed, with its offsets in the template.
const getErrorRange = (error: unknown): ReasonTemplateErrorRange | undefined => {
  if (typeof error !== 'object' || error === null || !('token' in error)) {
    return undefined;
  }
  const { token } = error;
  if (typeof token !== 'object' || token === null || !('begin' in token) || !('end' in token)) {
    return undefined;
  }
  const { begin, end } = token;
  return typeof begin === 'number' && typeof end === 'number' ? { begin, end } : undefined;
};

/**
 * Checks that a reason template parses the way the executor parses it, so the form rejects what the
 * server would. On failure the message is the engine's own, which includes the line and column, and
 * the range is the token that failed, when the engine reports it. Variables are not checked.
 */
export const parseReasonTemplate = (template: string): ReasonTemplateParseResult => {
  try {
    getEngine().parse(template);
    return { valid: true };
  } catch (error) {
    return {
      valid: false,
      message: error instanceof Error ? error.message : String(error),
      range: getErrorRange(error),
    };
  }
};

/** A variable the template reads: its root (`data`, `rule`...) and the rest of the path, dot-joined. */
export interface ReasonTemplateReference {
  root: string;
  path: string;
}

/**
 * The variables the template reads that it does not define itself (`assign` and `for` locals are
 * left out), so `data.host.name` gives `{ root: 'data', path: 'host.name' }`. References the engine
 * cannot resolve statically, like the `name` in `data[name]`, come back as their own variable. A
 * template that does not parse has none.
 */
export const getReasonTemplateReferences = (template: string): ReasonTemplateReference[] => {
  try {
    return getEngine()
      .globalVariableSegmentsSync(template)
      .flatMap(([root, ...rest]) =>
        typeof root === 'string' &&
        rest.every((segment) => typeof segment === 'string' || typeof segment === 'number')
          ? [{ root, path: rest.join('.') }]
          : []
      );
  } catch {
    return [];
  }
};

/** Tells the user what to do about a parse error and keeps the engine message as the detail. */
export const formatReasonTemplateError = (message: string): string =>
  i18n.translate('xpack.alertingV2.ruleForm.reasonInvalidTemplateError', {
    defaultMessage:
      'The reason template has a syntax error. Fix it to continue. Details: {message}',
    values: { message },
  });
