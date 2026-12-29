/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isConditionalNode, selectConditionalBranch } from './conditional_values';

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

const EXACT_TEMPLATE = /^\{\{\s*([a-zA-Z0-9_.]+)(\?)?\s*\}\}$/;
const EMBEDDED_TEMPLATE = /\{\{\s*([a-zA-Z0-9_.]+)(\?)?\s*\}\}/g;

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

const renderString = (
  value: string,
  context: TemplateContext,
  allowOptionalObjectValue: boolean
): unknown => {
  const exactMatch = value.match(EXACT_TEMPLATE);
  if (exactMatch) {
    const resolved = resolveTemplatePath(exactMatch[1], context);
    if (resolved === undefined && (exactMatch[2] !== '?' || !allowOptionalObjectValue)) {
      if (exactMatch[2] === '?') {
        throw new TemplateRenderError(
          'Optional templates are only supported as exact object values.'
        );
      }
      throw new TemplateRenderError(
        `Declarative template "${exactMatch[1]}" did not resolve to a value.`
      );
    }
    return resolved;
  }
  if ([...value.matchAll(EMBEDDED_TEMPLATE)].some((match) => match[2] === '?')) {
    throw new TemplateRenderError('Optional templates are only supported as exact object values.');
  }
  return value.replace(EMBEDDED_TEMPLATE, (_match, path: string) => {
    const resolved = resolveTemplatePath(path, context);
    if (resolved === undefined) {
      throw new TemplateRenderError(`Declarative template "${path}" did not resolve to a value.`);
    }
    return String(resolved);
  });
};

/** Encodes interpolated URL values so they cannot change path or query structure. */
export const renderUrlTemplate = (value: string, context: TemplateContext): string =>
  value.replace(EMBEDDED_TEMPLATE, (_match, path: string, optional: string, offset: number) => {
    if (optional === '?') {
      throw new TemplateRenderError('Optional templates are not supported in URLs.');
    }
    const resolved = resolveTemplatePath(path, context);
    if (resolved === undefined || resolved === null) {
      throw new TemplateRenderError(`Declarative template "${path}" did not resolve to a value.`);
    }
    if (
      typeof resolved !== 'string' &&
      typeof resolved !== 'number' &&
      typeof resolved !== 'boolean'
    ) {
      throw new TemplateRenderError(`Declarative URL template "${path}" must resolve to a scalar.`);
    }
    const rendered = String(resolved);
    if (rendered === '.' || rendered === '..') {
      throw new TemplateRenderError(`Declarative URL template "${path}" is a dot path segment.`);
    }
    return encodeURIComponent(rendered);
  });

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
