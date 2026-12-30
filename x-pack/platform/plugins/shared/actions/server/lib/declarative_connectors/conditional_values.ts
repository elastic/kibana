/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DeclarativeConnectorSpec } from './types';

/** Feature key the version gate uses for specs that contain conditional values. */
export const CONDITIONAL_VALUES_FEATURE = 'conditional_values';
/** Lowest schema version that may contain conditional values. */
export const CONDITIONAL_VALUES_MIN_SCHEMA_VERSION = 2;

const IF_SET_KEY = '$ifSet';
const WHEN_KEY = '$when';
const SWITCH_KEY = '$switch';
const DIRECTIVE_KEYS: readonly string[] = [IF_SET_KEY, WHEN_KEY, SWITCH_KEY];
const ALLOWED_KEYS: Readonly<Record<string, readonly string[]>> = {
  [IF_SET_KEY]: [IF_SET_KEY, 'value', 'default'],
  [WHEN_KEY]: [WHEN_KEY, 'value'],
  [SWITCH_KEY]: [SWITCH_KEY, 'cases', 'default'],
};
const CONDITION_PATH = /^(input|config)(\.[a-zA-Z0-9_]+)+$/;
const UNSAFE_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

type PlainObject = Record<string, unknown>;

const isPlainObject = (value: unknown): value is PlainObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * A conditional node is an object with a `$ifSet`, `$when` or `$switch` key. Only these three
 * exact keys are reserved, so other `$` keys (such as OData `$filter`) stay ordinary data.
 */
export const isConditionalNode = (value: unknown): value is PlainObject =>
  isPlainObject(value) && DIRECTIVE_KEYS.some((key) => Object.hasOwn(value, key));

const getDirective = (node: PlainObject): string | undefined => {
  const directives = DIRECTIVE_KEYS.filter((key) => Object.hasOwn(node, key));
  return directives.length === 1 ? directives[0] : undefined;
};

/** Returns a message when the condition is not an `input.*` or `config.*` path. */
const validateConditionPath = (directive: string, condition: unknown): string | undefined => {
  if (typeof condition !== 'string' || !CONDITION_PATH.test(condition)) {
    return `${directive} must name an input or config path such as "input.name", received ${JSON.stringify(
      condition
    )}. Conditions cannot read the response.`;
  }
  const unsafe = condition.split('.').find((segment) => UNSAFE_PATH_SEGMENTS.has(segment));
  return unsafe === undefined
    ? undefined
    : `${directive} contains unsafe path segment "${unsafe}".`;
};

/** Returns a message describing why a conditional node is malformed, or undefined when valid. */
export const validateConditionalNode = (node: PlainObject): string | undefined => {
  const directives = DIRECTIVE_KEYS.filter((key) => Object.hasOwn(node, key));
  if (directives.length !== 1) {
    return `A conditional value may use only one of ${DIRECTIVE_KEYS.join(', ')}.`;
  }
  const [directive] = directives;
  const allowedKeys = ALLOWED_KEYS[directive];
  const unknownKey = Object.keys(node).find((key) => !allowedKeys.includes(key));
  if (unknownKey !== undefined) {
    return `${directive} does not support the key "${unknownKey}". Allowed keys: ${allowedKeys.join(
      ', '
    )}.`;
  }
  const pathError = validateConditionPath(directive, node[directive]);
  if (pathError) {
    return pathError;
  }
  if (directive === SWITCH_KEY) {
    if (!isPlainObject(node.cases) || Object.keys(node.cases).length === 0) {
      return `${SWITCH_KEY} requires a non-empty "cases" object.`;
    }
    return undefined;
  }
  return Object.hasOwn(node, 'value') ? undefined : `${directive} requires a "value".`;
};

export type ConditionalSelection = { selected: false } | { selected: true; value: unknown };

const DROPPED: ConditionalSelection = { selected: false };

const selectDefault = (node: PlainObject): ConditionalSelection =>
  Object.hasOwn(node, 'default') ? { selected: true, value: node.default } : DROPPED;

/**
 * Picks the branch of a conditional node for the given inputs. The chosen value is returned
 * unrendered. `resolve` reads an `input.*` or `config.*` path; `fail` reports a render error.
 */
export const selectConditionalBranch = (
  node: PlainObject,
  resolve: (path: string) => unknown,
  fail: (message: string) => never
): ConditionalSelection => {
  const invalid = validateConditionalNode(node);
  if (invalid) {
    return fail(invalid);
  }
  const directive = getDirective(node) as string;
  const resolved = resolve(node[directive] as string);

  if (directive === IF_SET_KEY) {
    return resolved === undefined ? selectDefault(node) : { selected: true, value: node.value };
  }
  if (directive === WHEN_KEY) {
    if (resolved !== undefined && typeof resolved !== 'boolean') {
      return fail(`${WHEN_KEY} "${node[directive]}" must resolve to a boolean.`);
    }
    return resolved === true ? { selected: true, value: node.value } : DROPPED;
  }

  const cases = node.cases as PlainObject;
  if (
    resolved !== undefined &&
    typeof resolved !== 'string' &&
    typeof resolved !== 'number' &&
    typeof resolved !== 'boolean'
  ) {
    return fail(`${SWITCH_KEY} "${node[directive]}" must resolve to a string, number or boolean.`);
  }
  if (resolved !== undefined && Object.hasOwn(cases, String(resolved))) {
    return { selected: true, value: cases[String(resolved)] };
  }
  return selectDefault(node);
};

/** Throws when any conditional node in a request template is malformed. */
export const assertConditionalValuesAreValid = (
  actionName: string,
  value: unknown,
  fail: (message: string) => never
): void => {
  if (Array.isArray(value)) {
    value.forEach((item) => assertConditionalValuesAreValid(actionName, item, fail));
    return;
  }
  if (!isPlainObject(value)) {
    return;
  }
  if (isConditionalNode(value)) {
    const invalid = validateConditionalNode(value);
    if (invalid) {
      fail(`Action "${actionName}": ${invalid}`);
    }
  }
  for (const nested of Object.values(value)) {
    assertConditionalValuesAreValid(actionName, nested, fail);
  }
};

const containsConditionalNode = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(containsConditionalNode);
  }
  if (!isPlainObject(value)) {
    return false;
  }
  return isConditionalNode(value) || Object.values(value).some(containsConditionalNode);
};

/** Reports whether any request in the spec uses `$ifSet`, `$when` or `$switch`. */
export const usesConditionalValues = (spec: DeclarativeConnectorSpec): boolean =>
  [
    ...Object.values(spec.actions).flatMap(({ request }) =>
      Array.isArray(request) ? request : [request]
    ),
    spec.test.request,
  ].some(({ query, headers, body }) => [query, headers, body].some(containsConditionalNode));
