/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { UNSAFE_PATH_SEGMENTS } from './render_template';
import type {
  DeclarativeAction,
  DeclarativeConnectorSpec,
  DeclarativeRequest,
  DeclarativeRequestVariant,
  DeclarativeRequestWhen,
} from './types';

/** Feature key a spec declares when it uses request variants (needs schema version 2). */
export const REQUEST_VARIANTS_FEATURE_KEY = 'request_variants';

export const MAX_REQUEST_VARIANTS = 16;
const MAX_CONDITION_PATHS = 16;
const CONDITION_PATH = /^(input|config)(\.[a-zA-Z0-9_]+)+$/;

const conditionPathSchema = lazySchema(() =>
  z
    .string()
    .max(256)
    .superRefine((path, context) => {
      if (!CONDITION_PATH.test(path)) {
        context.addIssue({
          code: 'custom',
          message: `"${path}" is not a valid condition path. Use input.<name> or config.<name>.`,
        });
        return;
      }
      const unsafe = path.split('.').find((segment) => UNSAFE_PATH_SEGMENTS.has(segment));
      if (unsafe !== undefined) {
        context.addIssue({
          code: 'custom',
          message: `Condition path "${path}" contains unsafe path segment "${unsafe}".`,
        });
      }
    })
);

/** The `when` of a request variant: `set` and `unset` lists, all of whose conditions must hold. */
export const requestWhenSchema = lazySchema(() =>
  z
    .object({
      set: z.array(conditionPathSchema).min(1).max(MAX_CONDITION_PATHS).optional(),
      unset: z.array(conditionPathSchema).min(1).max(MAX_CONDITION_PATHS).optional(),
    })
    .strict()
    .superRefine((when, context) => {
      if (when.set === undefined && when.unset === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'A "when" needs "set" or "unset".',
        });
        return;
      }
      const unset = new Set(when.unset ?? []);
      for (const path of when.set ?? []) {
        if (unset.has(path)) {
          context.addIssue({
            code: 'custom',
            message: `"${path}" cannot be both set and unset.`,
          });
        }
      }
    })
);

/** Checks the order and default of a list of variants. Returns one message per problem. */
export const validateRequestVariantList = (variants: DeclarativeRequestVariant[]): string[] => {
  const problems: string[] = [];
  if (variants.length === 0) {
    return ['A request list needs at least one request.'];
  }
  if (variants.length > MAX_REQUEST_VARIANTS) {
    problems.push(`A request list can have at most ${MAX_REQUEST_VARIANTS} requests.`);
  }
  const last = variants.length - 1;
  variants.forEach((variant, index) => {
    if (index < last && variant.when === undefined) {
      problems.push(
        `Request ${index} has no "when" but is not the last request, so the requests after it can never be sent. A request without "when" is the default and must come last.`
      );
    }
  });
  if (variants[last].when !== undefined) {
    problems.push(
      'The last request must have no "when": it is the default that is sent when no other "when" matches.'
    );
  }
  return problems;
};

/** Every `when` path must start at a property the action input (or the connector config) declares. */
export const findUnknownConditionPaths = (
  when: DeclarativeRequestWhen | undefined,
  schemas: {
    input: { properties?: Record<string, unknown> };
    config: { properties?: Record<string, unknown> };
  }
): string[] =>
  [...(when?.set ?? []), ...(when?.unset ?? [])].filter((path) => {
    const [root, name] = path.split('.');
    const properties = root === 'input' ? schemas.input.properties : schemas.config.properties;
    return properties === undefined || !Object.prototype.hasOwnProperty.call(properties, name);
  });

const isSet = (path: string, context: { input: unknown; config: unknown }): boolean => {
  const [root, ...segments] = path.split('.');
  let current: unknown = root === 'input' ? context.input : context.config;
  for (const segment of segments) {
    if (
      current === null ||
      typeof current !== 'object' ||
      !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      return false;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current !== undefined && current !== null;
};

const matchesWhen = (
  when: DeclarativeRequestWhen | undefined,
  context: { input: Record<string, unknown>; config: Record<string, unknown> }
): boolean =>
  when === undefined ||
  ((when.set ?? []).every((path) => isSet(path, context)) &&
    (when.unset ?? []).every((path) => !isSet(path, context)));

/** The requests of an action as a list: a single request is a list of one. */
export const getActionRequests = (
  action: Pick<DeclarativeAction, 'request'>
): DeclarativeRequest[] => (Array.isArray(action.request) ? action.request : [action.request]);

/**
 * Returns the request to send for these inputs: the first variant whose `when` matches. The
 * returned request has no `when`. Exactly one request is selected, never a sequence.
 */
export const selectRequestVariant = (
  request: DeclarativeRequest | DeclarativeRequestVariant[],
  context: { input: Record<string, unknown>; config?: Record<string, unknown> }
): DeclarativeRequest => {
  if (!Array.isArray(request)) {
    return request;
  }
  const fullContext = { input: context.input, config: context.config ?? {} };
  const selected = request.find((variant) => matchesWhen(variant.when, fullContext));
  if (selected === undefined) {
    throw new Error('No declarative request variant matches the inputs.');
  }
  const withoutWhen: DeclarativeRequestVariant = { ...selected };
  delete withoutWhen.when;
  return withoutWhen;
};

/** The scope implied by the methods of all variants: destroy over write over read. */
export const defaultScopeForRequests = (
  requests: DeclarativeRequest[]
): 'read' | 'write' | 'destroy' => {
  const methods = requests.map((request) => request.method);
  if (methods.includes('DELETE')) return 'destroy';
  if (methods.some((method) => method !== 'GET')) return 'write';
  return 'read';
};

/** Whether any action of the spec uses request variants, which needs schema version 2. */
export const usesRequestVariants = (spec: Pick<DeclarativeConnectorSpec, 'actions'>): boolean =>
  Object.values(spec.actions).some((action) => Array.isArray(action.request));
