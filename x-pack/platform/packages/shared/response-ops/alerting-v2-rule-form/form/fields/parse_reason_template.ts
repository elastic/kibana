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

/** Editor positions (1-based line and column) of a piece of the template. */
export interface ReasonTemplateRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

/** A variable the template reads: its root (`data`, `rule`...), the rest of the path and where it is. */
export interface ReasonTemplateReference {
  root: string;
  path: string;
  range: ReasonTemplateRange;
}

// Where a variable ends: the identifier, then any `.name` or `[...]` that follows. The engine only
// reports where it starts. Quotes inside brackets are skipped, so `data["a]b"]` is read whole.
const IDENTIFIER = /[\w-]/;
const findVariableEnd = (template: string, start: number): number => {
  let index = start;
  const skipIdentifier = () => {
    while (index < template.length && IDENTIFIER.test(template[index])) {
      index++;
    }
  };
  skipIdentifier();
  while (index < template.length) {
    if (template[index] === '.' && IDENTIFIER.test(template[index + 1] ?? '')) {
      index++;
      skipIdentifier();
    } else if (template[index] === '[') {
      let quote: string | undefined;
      index++;
      while (index < template.length && (quote || template[index] !== ']')) {
        if (quote && template[index] === quote) {
          quote = undefined;
        } else if (!quote && (template[index] === '"' || template[index] === "'")) {
          quote = template[index];
        }
        index++;
      }
      index++;
    } else {
      break;
    }
  }
  return Math.min(index, template.length);
};

const offsetToPosition = (template: string, offset: number) => {
  const lines = template.slice(0, offset).split('\n');
  return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
};

const lineColumnToOffset = (template: string, row: number, col: number): number =>
  template
    .split('\n')
    .slice(0, row - 1)
    .reduce((offset, line) => offset + line.length + 1, 0) +
  (col - 1);

/**
 * The variables the template reads that it does not define itself (`assign` and `for` locals are
 * left out), in the order they appear: `data.host.name` gives `{ root: 'data', path: 'host.name' }`
 * and the range of that text. References the engine cannot resolve statically, like the `name` in
 * `data[name]`, come back as their own variable. A template that does not parse has none.
 */
export const getReasonTemplateReferences = (template: string): ReasonTemplateReference[] => {
  try {
    const { globals } = getEngine().parseAndAnalyzeSync(template);
    return Object.values(globals)
      .flat()
      .flatMap((variable) => {
        const [root, ...rest] = variable.toArray();
        if (
          typeof root !== 'string' ||
          !rest.every((segment) => typeof segment === 'string' || typeof segment === 'number')
        ) {
          return [];
        }
        const start = lineColumnToOffset(template, variable.location.row, variable.location.col);
        const begin = offsetToPosition(template, start);
        const end = offsetToPosition(template, findVariableEnd(template, start));
        return [
          {
            root,
            path: rest.join('.'),
            range: {
              startLineNumber: begin.lineNumber,
              startColumn: begin.column,
              endLineNumber: end.lineNumber,
              endColumn: end.column,
            },
          },
        ];
      })
      .sort(
        (a, b) =>
          a.range.startLineNumber - b.range.startLineNumber ||
          a.range.startColumn - b.range.startColumn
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
