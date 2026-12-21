/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionUnderCheck } from './checked_action';
import { toOperationKey } from '../../emulator/contract/operation_schemas';
import { isRecord } from '../../emulator/schema/schema_walk';

/** Values a response enum gained, which the handler is run against. */
export interface EnumValueTarget {
  /** The operation as the committed manifest names it, which tells apart the same field of two. */
  readonly operation: string;
  /**
   * The `METHOD /path` the operation has in the committed snapshot and, if moved, in the latest
   * spec; the response of any of them is changed.
   */
  readonly operations: readonly string[];
  /** The response field, as `FieldUse` names it: `items` stands for each element of an array. */
  readonly field: string;
  readonly values: readonly string[];
  /** The JSON type of the values when it isn't a string, for a field the sample leaves out. */
  readonly valueType?: 'number' | 'boolean';
}

/** What `checkEnumValues` returns for a value: the operation, field and value it was run on. */
export const enumValueKey = (operation: string, field: string, value: string): string =>
  `${operation} ${field} ${value}`;

// The value as the field holds its other values, or as the spec declares it when the sample
// leaves the field out: an enum of numbers or booleans is spelled out in the spec as text.
const asFieldValue = (
  value: string,
  existing: unknown,
  declared?: 'number' | 'boolean'
): unknown => {
  const type =
    typeof existing === 'number' || typeof existing === 'boolean' ? typeof existing : declared;
  if (type === 'number' && value.trim() !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return type === 'boolean' && (value === 'true' || value === 'false') ? value === 'true' : value;
};

/**
 * Sets the field of a response to a value, in each element of an array it is in. Returns how many
 * places it set, none when the objects it is in are not in the response.
 */
export const setResponseField = (
  body: unknown,
  segments: readonly string[],
  value: string,
  declared?: 'number' | 'boolean'
): number => {
  const [head, ...rest] = segments;
  if (head === undefined) {
    return 0;
  }
  if (Array.isArray(body)) {
    const elements = head === 'items' ? rest : segments;
    return body.reduce<number>((count, element, index) => {
      if (elements.length > 0) {
        return count + setResponseField(element, elements, value, declared);
      }
      body[index] = asFieldValue(value, element, declared);
      return count + 1;
    }, 0);
  }
  if (!isRecord(body)) {
    return 0;
  }
  if (head in body) {
    if (rest.length > 0) {
      return setResponseField(body[head], rest, value, declared);
    }
    body[head] = asFieldValue(value, body[head], declared);
    return 1;
  }
  // The sample leaves out optional properties deep in a response, which the spec documents and
  // the handler may read, so a field missing from an object is added to it.
  if (rest.length === 0) {
    body[head] = asFieldValue(value, undefined, declared);
    return 1;
  }
  return 0;
};

/**
 * Runs an action against responses in which an enum holds each value it gained, and returns the
 * the `enumValueKey`s of the operation, field and value the handler handled: those it didn't throw
 * on, and that a response held at least once. A value the action never got a response with,
 * because it doesn't call the operation or the sample lacks the objects the field is in, isn't
 * returned, so it stays reported.
 */
export const checkEnumValues = async (
  { inputs, action, open, baselineOf }: ActionUnderCheck,
  targets: readonly EnumValueTarget[]
): Promise<Set<string>> => {
  const handled = new Set<string>();
  const failed = new Set<string>();
  // How an input runs doesn't depend on the value, so it is worked out once.
  const baselines: Array<{ input: unknown; overrides: boolean }> = [];
  for (const input of inputs) {
    const baseline = await baselineOf(input);
    if (baseline !== undefined) {
      baselines.push({ input, overrides: baseline.overrides });
    }
  }
  for (const { operation: committed, operations, field, values, valueType } of targets) {
    const segments = field.split('/').filter((segment) => segment !== '');
    for (const value of values) {
      const key = enumValueKey(committed, field, value);
      for (const { input, overrides } of baselines) {
        let set = 0;
        const { runAction, exceeded, emulator } = await open({
          overrides,
          respond: async (operation, request, context) => {
            const response = await context.next();
            const reached = operations.includes(toOperationKey(operation));
            if (reached && response.statusCode < 300) {
              set += setResponseField(response.body, segments, value, valueType);
            }
            return response;
          },
        });
        let thrown = false;
        try {
          await runAction(action, input);
        } catch {
          thrown = true;
        }
        const refused = emulator.calls.some(({ token, status }) => !token && status >= 400);
        // A handler stopped for sending too many requests, or one the emulator refused a request
        // of, isn't about the value: those are the other checks' to report.
        if (set > 0 && thrown && !exceeded() && !refused) {
          failed.add(key);
        } else if (set > 0 && !thrown) {
          handled.add(key);
        }
      }
    }
  }
  return new Set([...handled].filter((key) => !failed.has(key)));
};
