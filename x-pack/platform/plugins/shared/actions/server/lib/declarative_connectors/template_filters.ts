/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Template syntax for declarative connector requests:
 *
 *   {{ input.x }}                          plain substitution
 *   {{ input.x? }}                         optional (exact object values only)
 *   {{ input.x | join(',') | upper }}      filters, applied left to right
 *   {{ '{{' }} and {{ '}}' }}              literal braces
 *
 * The filter list is closed. Arguments are quoted strings or numbers only, there are no
 * expressions and no user-defined filters.
 */

export const TEMPLATE_FILTERS_FEATURE = 'template_filters';

/**
 * Thrown for an invalid template (`phase: 'syntax'`, found at parse time) or for a filter that
 * cannot be applied to the value it receives (`phase: 'runtime'`).
 */
export class TemplateFilterError extends Error {
  public readonly phase: 'syntax' | 'runtime';

  constructor(message: string, phase: 'syntax' | 'runtime' = 'runtime') {
    super(message);
    this.phase = phase;
    this.name = 'TemplateFilterError';
  }
}

export type TemplateFilterArgument = string | number;

export interface ParsedTemplateFilter {
  name: string;
  args: readonly TemplateFilterArgument[];
}

export type TemplateToken =
  | { kind: 'text'; text: string; isEscape: boolean }
  | {
      kind: 'ref';
      path: string;
      optional: boolean;
      filters: readonly ParsedTemplateFilter[];
      source: string;
    };

interface FilterDefinition {
  argTypes: ReadonlyArray<'string' | 'number'>;
  apply: (value: unknown, args: readonly TemplateFilterArgument[]) => string | number;
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const describe = (value: unknown): string =>
  Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;

const requireScalar = (filter: string, value: unknown): string => {
  if (!isScalar(value)) {
    throw new TemplateFilterError(
      `Filter "${filter}" expects a string, number or boolean but received ${describe(value)}.`
    );
  }
  return String(value);
};

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** A string must be an ISO 8601 date-time with a time zone. A number is epoch milliseconds. */
const toEpochMillis = (filter: string, value: unknown): number => {
  let millis: number;
  if (typeof value === 'number') {
    millis = value;
  } else if (typeof value === 'string' && ISO_DATE_TIME.test(value)) {
    millis = Date.parse(value);
  } else {
    throw new TemplateFilterError(
      `Filter "${filter}" expects an ISO 8601 date-time string with a time zone or a number of epoch milliseconds but received ${
        typeof value === 'string' ? `"${value}"` : describe(value)
      }.`
    );
  }
  if (!Number.isFinite(millis) || Number.isNaN(new Date(millis).getTime())) {
    throw new TemplateFilterError(`Filter "${filter}" received an invalid date.`);
  }
  return millis;
};

export const TEMPLATE_FILTERS: Readonly<Record<string, FilterDefinition>> = {
  join: {
    argTypes: ['string'],
    apply: (value, [separator]) => {
      if (!Array.isArray(value)) {
        throw new TemplateFilterError(
          `Filter "join" expects an array but received ${describe(value)}.`
        );
      }
      return value.map((item) => requireScalar('join', item)).join(String(separator));
    },
  },
  json: {
    argTypes: [],
    apply: (value) => {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) {
        throw new TemplateFilterError(`Filter "json" cannot serialize ${describe(value)}.`);
      }
      return serialized;
    },
  },
  epochSeconds: {
    argTypes: [],
    apply: (value) => Math.floor(toEpochMillis('epochSeconds', value) / 1000),
  },
  epochMillis: {
    argTypes: [],
    apply: (value) => Math.trunc(toEpochMillis('epochMillis', value)),
  },
  wrap: {
    argTypes: ['string', 'string'],
    apply: (value, [prefix, suffix]) => `${prefix}${requireScalar('wrap', value)}${suffix}`,
  },
  lower: { argTypes: [], apply: (value) => requireScalar('lower', value).toLowerCase() },
  upper: { argTypes: [], apply: (value) => requireScalar('upper', value).toUpperCase() },
  urlencode: {
    argTypes: [],
    apply: (value) => encodeURIComponent(requireScalar('urlencode', value)),
  },
};

const FILTER_NAMES = Object.keys(TEMPLATE_FILTERS).join(', ');
const PATH_CHARS = /[a-zA-Z0-9_.]/;
const NAME_CHARS = /[a-zA-Z0-9]/;
const NUMBER = /^-?\d+(\.\d+)?/;
const ESCAPABLE = new Set(['{{', '}}']);

/** Parses the text between `{{` and `}}`. Returns a literal text token for the brace escape. */
const parseExpression = (expression: string, source: string): TemplateToken => {
  const fail = (detail: string): never => {
    throw new TemplateFilterError(`Template "${source}" is invalid: ${detail}`, 'syntax');
  };
  let pos = 0;
  const skipSpace = () => {
    while (pos < expression.length && /\s/.test(expression[pos])) pos++;
  };
  const readString = (): string => {
    const quote = expression[pos];
    const end = expression.indexOf(quote, pos + 1);
    if (end === -1) {
      return fail('unterminated string literal.');
    }
    const text = expression.slice(pos + 1, end);
    pos = end + 1;
    return text;
  };

  skipSpace();
  if (expression[pos] === "'" || expression[pos] === '"') {
    const literal = readString();
    skipSpace();
    if (pos < expression.length) {
      return fail('unexpected characters after the string literal.');
    }
    if (!ESCAPABLE.has(literal)) {
      return fail(`only "{{" and "}}" can be written as string literals, received "${literal}".`);
    }
    return { kind: 'text', text: literal, isEscape: true };
  }

  const pathStart = pos;
  while (pos < expression.length && PATH_CHARS.test(expression[pos])) pos++;
  const path = expression.slice(pathStart, pos);
  if (path === '') {
    return fail('expected input.<name> or config.<name>.');
  }
  let optional = false;
  if (expression[pos] === '?') {
    optional = true;
    pos++;
  }

  const filters: ParsedTemplateFilter[] = [];
  for (skipSpace(); pos < expression.length; skipSpace()) {
    if (expression[pos] !== '|') {
      return fail(`unexpected "${expression[pos]}", expected "|" before a filter.`);
    }
    pos++;
    skipSpace();
    const nameStart = pos;
    while (pos < expression.length && NAME_CHARS.test(expression[pos])) pos++;
    const name = expression.slice(nameStart, pos);
    if (name === '') {
      return fail('expected a filter name after "|".');
    }
    if (!Object.prototype.hasOwnProperty.call(TEMPLATE_FILTERS, name)) {
      return fail(`unknown filter "${name}". Supported filters: ${FILTER_NAMES}.`);
    }
    const { argTypes } = TEMPLATE_FILTERS[name];
    const args: TemplateFilterArgument[] = [];
    skipSpace();
    if (expression[pos] === '(') {
      pos++;
      skipSpace();
      if (expression[pos] === ')') {
        pos++;
      } else {
        for (;;) {
          skipSpace();
          if (expression[pos] === "'" || expression[pos] === '"') {
            args.push(readString());
          } else {
            const number = expression.slice(pos).match(NUMBER);
            if (!number) {
              return fail(`arguments of "${name}" must be quoted strings or numbers.`);
            }
            args.push(Number(number[0]));
            pos += number[0].length;
          }
          skipSpace();
          if (expression[pos] === ',') {
            pos++;
          } else if (expression[pos] === ')') {
            pos++;
            break;
          } else {
            return fail(`expected "," or ")" in the arguments of "${name}".`);
          }
        }
      }
    }
    if (args.length !== argTypes.length) {
      return fail(
        `filter "${name}" takes ${argTypes.length} argument${
          argTypes.length === 1 ? '' : 's'
        } but received ${args.length}.`
      );
    }
    args.forEach((arg, index) => {
      if (typeof arg !== argTypes[index]) {
        fail(`argument ${index + 1} of "${name}" must be a ${argTypes[index]}.`);
      }
    });
    filters.push({ name, args });
  }
  return { kind: 'ref', path, optional, filters, source };
};

/**
 * Splits a string into text and `{{ ... }}` reference tokens. Quoted strings inside an
 * expression may contain braces. A bare `}}` or an unterminated `{{` is a syntax error.
 */
export const tokenizeTemplate = (value: string): TemplateToken[] => {
  const tokens: TemplateToken[] = [];
  let text = '';
  let index = 0;
  const flush = () => {
    if (text !== '') {
      tokens.push({ kind: 'text', text, isEscape: false });
      text = '';
    }
  };
  while (index < value.length) {
    if (value.startsWith('}}', index)) {
      throw new TemplateFilterError(
        `Unmatched "}}" in "${value}". Write a literal as {{ '}}' }}.`,
        'syntax'
      );
    }
    if (!value.startsWith('{{', index)) {
      text += value[index++];
      continue;
    }
    let end = index + 2;
    let quote: string | undefined;
    while (end < value.length) {
      const char = value[end];
      if (quote) {
        if (char === quote) quote = undefined;
      } else if (char === "'" || char === '"') {
        quote = char;
      } else if (value.startsWith('}}', end)) {
        break;
      }
      end++;
    }
    if (end >= value.length) {
      throw new TemplateFilterError(
        `Unterminated "{{" in "${value}". Write a literal as {{ '{{' }}.`,
        'syntax'
      );
    }
    if (value[end + 2] === '}') {
      throw new TemplateFilterError(`Too many closing braces in "${value}".`, 'syntax');
    }
    const source = value.slice(index, end + 2);
    const token = parseExpression(value.slice(index + 2, end), source);
    flush();
    tokens.push(token);
    index = end + 2;
  }
  flush();
  return tokens;
};

/** Applies filters left to right. Throws `TemplateFilterError` on a type mismatch. */
export const applyTemplateFilters = (
  value: unknown,
  filters: readonly ParsedTemplateFilter[]
): unknown =>
  filters.reduce<unknown>(
    (current, { name, args }) => TEMPLATE_FILTERS[name].apply(current, args),
    value
  );

const stringUsesFilters = (value: string): boolean => {
  try {
    return tokenizeTemplate(value).some(
      (token) =>
        (token.kind === 'text' && token.isEscape) ||
        (token.kind === 'ref' && token.filters.length > 0)
    );
  } catch {
    return false;
  }
};

const valueUsesFilters = (value: unknown): boolean => {
  if (typeof value === 'string') {
    return stringUsesFilters(value);
  }
  if (Array.isArray(value)) {
    return value.some(valueUsesFilters);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some(valueUsesFilters);
  }
  return false;
};

interface SpecWithRequests {
  actions: Record<string, { request: unknown }>;
  test: { request: unknown };
}

/**
 * Whether a parsed spec uses template filters or the literal-brace escape. Feature key
 * `TEMPLATE_FILTERS_FEATURE`; the version gate requires schema version 2 for it.
 */
export const usesTemplateFilters = (spec: SpecWithRequests): boolean =>
  valueUsesFilters(Object.values(spec.actions).map((action) => action.request)) ||
  valueUsesFilters(spec.test.request);
