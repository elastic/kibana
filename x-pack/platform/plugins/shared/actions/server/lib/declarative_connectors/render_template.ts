/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isConditionalNode, selectConditionalBranch } from './conditional_values';
import {
  applyTemplateFilters,
  tokenizeTemplate,
  TemplateFilterError,
  type ParsedTemplateFilter,
  type TemplateToken,
} from './template_filters';

export interface TemplateContext {
  input: Record<string, unknown>;
  config: Record<string, unknown>;
}

export const UNSAFE_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

/** Thrown when a template path is unsafe, unknown, or missing an embedded value. */
export class TemplateRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateRenderError';
  }
}

const tokenize = (value: string): TemplateToken[] => {
  try {
    return tokenizeTemplate(value);
  } catch (error) {
    throw new TemplateRenderError(error instanceof Error ? error.message : String(error));
  }
};

const filterValue = (
  value: unknown,
  path: string,
  filters: readonly ParsedTemplateFilter[]
): unknown => {
  try {
    return applyTemplateFilters(value, filters);
  } catch (error) {
    if (error instanceof TemplateFilterError) {
      throw new TemplateRenderError(`Declarative template "${path}": ${error.message}`);
    }
    throw error;
  }
};

const resolveTemplatePath = (path: string, context: TemplateContext): unknown => {
  const [root, ...segments] = path.split('.');
  if (root !== 'input' && root !== 'config') {
    throw new TemplateRenderError(
      `Declarative templates may only read from input or config. Received "${path}".`
    );
  }
  let current: unknown = context[root];
  for (const segment of segments) {
    if (UNSAFE_PATH_SEGMENTS.has(segment)) {
      throw new TemplateRenderError(`Unsafe declarative template path segment "${segment}".`);
    }
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
};

/**
 * A template that is the whole string keeps the native type of its value, so `epochSeconds`
 * yields a number. In a larger string every value, filtered or not, is converted with String().
 */
const renderString = (
  value: string,
  context: TemplateContext,
  allowOptionalObjectValue: boolean
): unknown => {
  const tokens = tokenize(value);
  const [first] = tokens;
  if (tokens.length === 1 && first.kind === 'ref') {
    const { path, optional, filters } = first;
    const resolved = resolveTemplatePath(path, context);
    if (resolved === undefined && (!optional || !allowOptionalObjectValue)) {
      if (optional) {
        throw new TemplateRenderError(
          'Optional templates are only supported as exact object values.'
        );
      }
      throw new TemplateRenderError(`Declarative template "${path}" did not resolve to a value.`);
    }
    // An unset optional input skips its filters so the key is dropped.
    return resolved === undefined ? undefined : filterValue(resolved, path, filters);
  }
  if (tokens.some((token) => token.kind === 'ref' && token.optional)) {
    throw new TemplateRenderError('Optional templates are only supported as exact object values.');
  }
  return tokens
    .map((token) => {
      if (token.kind === 'text') {
        return token.text;
      }
      const resolved = resolveTemplatePath(token.path, context);
      if (resolved === undefined) {
        throw new TemplateRenderError(
          `Declarative template "${token.path}" did not resolve to a value.`
        );
      }
      return String(filterValue(resolved, token.path, token.filters));
    })
    .join('');
};

/**
 * Encodes interpolated URL values so they cannot change path or query structure. Filters run
 * first and the final string is always percent-encoded, so a filter cannot add `/`, `?`, `#`,
 * `@` or `:` to the URL. `urlencode` is therefore redundant here and would double-encode.
 */
export const renderUrlTemplate = (value: string, context: TemplateContext): string =>
  tokenize(value)
    .map((token) => {
      if (token.kind === 'text') {
        return token.text;
      }
      const { path, optional, filters } = token;
      if (optional) {
        throw new TemplateRenderError('Optional templates are not supported in URLs.');
      }
      const resolved = resolveTemplatePath(path, context);
      if (resolved === undefined || resolved === null) {
        throw new TemplateRenderError(`Declarative template "${path}" did not resolve to a value.`);
      }
      const filtered = filterValue(resolved, path, filters);
      if (
        typeof filtered !== 'string' &&
        typeof filtered !== 'number' &&
        typeof filtered !== 'boolean'
      ) {
        throw new TemplateRenderError(
          `Declarative URL template "${path}" must resolve to a scalar.`
        );
      }
      const rendered = String(filtered);
      if (rendered === '.' || rendered === '..') {
        throw new TemplateRenderError(`Declarative URL template "${path}" is a dot path segment.`);
      }
      return encodeURIComponent(rendered);
    })
    .join('');

/** Renders `{{ input.x }}` and `{{ config.x }}` templates. Exact templates keep the raw value. */
export const renderTemplateValue = (
  value: unknown,
  context: TemplateContext,
  allowOptionalObjectValue = false
): unknown => {
  if (typeof value === 'string') {
    return renderString(value, context, allowOptionalObjectValue);
  }
  if (isConditionalNode(value)) {
    const selection = selectConditionalBranch(
      value,
      (path) => resolveTemplatePath(path, context),
      (message) => {
        throw new TemplateRenderError(message);
      }
    );
    return selection.selected
      ? renderTemplateValue(selection.value, context, allowOptionalObjectValue)
      : undefined;
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const rendered = renderTemplateValue(item, context);
      return rendered === undefined ? [] : [rendered];
    });
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, nested]) => {
        const rendered = renderTemplateValue(nested, context, true);
        return rendered === undefined ? [] : [[key, rendered]];
      })
    );
  }
  return value;
};
