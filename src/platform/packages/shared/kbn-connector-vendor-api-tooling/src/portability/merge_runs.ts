/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEqual } from 'lodash';
import { isRecord } from '../emulator/schema/schema_walk';
import { fail } from './not_portable';

const TEMPLATE = /^\{\{ [^}]+ \}\}$/;

const isTemplate = (value: unknown): value is string =>
  typeof value === 'string' && TEMPLATE.test(value);

/**
 * One boolean: true in one run, false in the other. Where the requests differ, the value must be
 * that boolean, passed as is.
 */
export const mergeBooleans = (
  whenTrue: unknown,
  whenFalse: unknown,
  booleanPath: string,
  where: string
): unknown => {
  if (JSON.stringify(whenTrue) === JSON.stringify(whenFalse)) {
    return whenTrue;
  }
  if (Array.isArray(whenTrue) && Array.isArray(whenFalse) && whenTrue.length === whenFalse.length) {
    return whenTrue.map((item, index) => mergeBooleans(item, whenFalse[index], booleanPath, where));
  }
  if (isRecord(whenTrue) && isRecord(whenFalse)) {
    const keys = new Set([...Object.keys(whenTrue), ...Object.keys(whenFalse)]);
    const merged: Record<string, unknown> = {};
    for (const key of keys) {
      if (!(key in whenTrue) || !(key in whenFalse)) {
        fail(
          `${where}: it sends "${key}" only when ${booleanPath} is ${key in whenTrue ? 'true' : 'false'}`,
          'conditional_value'
        );
      }
      merged[key] = mergeBooleans(whenTrue[key], whenFalse[key], booleanPath, `${where}.${key}`);
    }
    return merged;
  }
  const isBooleanPair =
    (whenTrue === true && whenFalse === false) || (whenTrue === 'true' && whenFalse === 'false');
  if (isBooleanPair) {
    return `{{ ${booleanPath} }}`;
  }
  return fail(
    `${where}: it sends a different value when ${booleanPath} changes`,
    'conditional_value'
  );
};

/** An enum, the value every run gives it, and what the request is with each other value. */
export interface EnumRuns<T = unknown> {
  readonly templatePath: string;
  readonly value: unknown;
  readonly others: ReadonlyArray<{ readonly value: unknown; readonly sent: T }>;
}

const TEMPLATE_PARTS = /(\{\{ [^}]+ \}\})/;

/** Replaces `from` in the text around the templates of a value. */
const replaceOutsideTemplates = (text: string, from: string, to: string): string =>
  text
    .split(TEMPLATE_PARTS)
    .map((part) => (TEMPLATE_PARTS.test(part) ? part : part.split(from).join(to)))
    .join('');

/**
 * One enum: `sent` is the request with the value every run gives it, and `others` with each other
 * value. Where they differ, the request must hold the enum's value itself, whole or within a text;
 * `templated`, which is `sent` with the templates found so far, gets the enum's template there.
 */
export const mergeEnum = (
  templated: unknown,
  sent: unknown,
  { templatePath, value, others }: EnumRuns,
  where: string
): unknown => {
  if (others.every((other) => isEqual(other.sent, sent))) {
    return templated;
  }
  if (
    Array.isArray(sent) &&
    Array.isArray(templated) &&
    others.every((other) => Array.isArray(other.sent) && other.sent.length === sent.length)
  ) {
    return sent.map((item, index) =>
      mergeEnum(
        templated[index],
        item,
        {
          templatePath,
          value,
          others: others.map((other) => ({
            value: other.value,
            sent: (other.sent as unknown[])[index],
          })),
        },
        where
      )
    );
  }
  if (isRecord(sent) && isRecord(templated) && others.every((other) => isRecord(other.sent))) {
    const requests = [sent, ...others.map((other) => other.sent as Record<string, unknown>)];
    const keys = new Set(requests.flatMap((request) => Object.keys(request)));
    const merged: Record<string, unknown> = {};
    for (const key of keys) {
      if (requests.some((request) => !(key in request))) {
        fail(
          `${where}: it sends "${key}" only when ${templatePath} has some of its values`,
          'conditional_value'
        );
      }
      merged[key] = mergeEnum(
        templated[key],
        sent[key],
        {
          templatePath,
          value,
          others: others.map((other) => ({
            value: other.value,
            sent: (other.sent as Record<string, unknown>)[key],
          })),
        },
        `${where}.${key}`
      );
    }
    return merged;
  }
  const template = `{{ ${templatePath} }}`;
  // A query or form sends a number as text.
  const isValue = (candidate: unknown, enumValue: unknown): boolean =>
    candidate === enumValue || candidate === String(enumValue);
  if (isValue(sent, value) && others.every((other) => isValue(other.sent, other.value))) {
    return template;
  }
  if (typeof sent === 'string' && typeof templated === 'string') {
    const isWithin = others.every(
      (other) => other.sent === replaceOutsideTemplates(sent, String(value), String(other.value))
    );
    if (isWithin) {
      return replaceOutsideTemplates(templated, String(value), template);
    }
  }
  return fail(
    `${where}: it sends a different value when ${templatePath} changes, other than the input itself`,
    'conditional_value'
  );
};

/** Lays the boolean templates found in each run over the request. */
export const overlay = (base: unknown, layer: unknown): unknown => {
  if (isTemplate(layer) && layer !== base) {
    return layer;
  }
  if (Array.isArray(base) && Array.isArray(layer)) {
    return base.map((item, index) => overlay(item, layer[index]));
  }
  if (isRecord(base) && isRecord(layer)) {
    return Object.fromEntries(
      Object.entries(base).map(([key, value]) => [key, overlay(value, layer[key])])
    );
  }
  return base;
};

/** What an input holds in the required-only run, `undefined` when it is left out. */
export type InputLookup = (templatePath: string) => unknown;

const templatePathOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? /^\{\{ ([^}]+) \}\}$/.exec(value)?.[1] : undefined;

const MAX_FALLBACK_LENGTH = 80;

const render = (value: unknown, inputOf: InputLookup): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  const exact = templatePathOf(value);
  return exact !== undefined
    ? inputOf(exact)
    : value.replace(/\{\{ ([^}]+) \}\}/g, (_match, templatePath) => String(inputOf(templatePath)));
};

// A query or form sends numbers and booleans as text, so scalars are compared as such.
const isSameValue = (a: unknown, b: unknown): boolean =>
  isRecord(a) || isRecord(b) || a === undefined || b === undefined
    ? isEqual(a, b)
    : isEqual(a, b) || String(a) === String(b);

/**
 * Fields of the full run that the required-only run leaves out become optional templates. The
 * others must be what their templates give for the inputs of the required-only run: a value that
 * depends on which inputs are set has no declarative form. Where the handler sends its own fallback
 * for an input that is left out, the template is kept and the fallback added to `handlerDefaults`.
 */
export const markOptional = (
  full: unknown,
  minimal: unknown,
  where: string,
  inputOf: InputLookup,
  handlerDefaults: string[]
): unknown => {
  if (Array.isArray(full) && Array.isArray(minimal) && full.length === minimal.length) {
    return full.map((item, index) =>
      markOptional(item, minimal[index], `${where}.${index}`, inputOf, handlerDefaults)
    );
  }
  if (!isRecord(full) || (minimal !== undefined && !isRecord(minimal))) {
    if (minimal === undefined) {
      // Only a key of an object can be left out, not a whole body.
      return fail(
        `${where}: it sends this only when an optional input is set`,
        'conditional_value'
      );
    }
    if (isSameValue(render(full, inputOf), minimal)) {
      return full;
    }
    const templatePath = templatePathOf(full);
    if (
      templatePath !== undefined &&
      minimal !== undefined &&
      inputOf(templatePath) === undefined
    ) {
      const fallback = templatePathOf(minimal) ?? JSON.stringify(minimal);
      handlerDefaults.push(
        `${templatePath} falls back to ${fallback.slice(0, MAX_FALLBACK_LENGTH)}`
      );
      return full;
    }
    return fail(
      `${where}: it sends a different value when an optional input is left out`,
      'conditional_value'
    );
  }
  const sent = minimal ?? {};
  const extra = Object.keys(sent).find((key) => sent[key] !== undefined && !(key in full));
  if (extra !== undefined) {
    fail(
      `${where}.${extra}: it sends this only when an optional input is left out`,
      'conditional_value'
    );
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(full)) {
    if (sent[key] === undefined) {
      if (!isTemplate(value)) {
        return fail(
          `${where}.${key}: it sends this only when an optional input is set`,
          'conditional_value'
        );
      }
      out[key] = value.replace(/ \}\}$/, '? }}');
      continue;
    }
    out[key] = markOptional(value, sent[key], `${where}.${key}`, inputOf, handlerDefaults);
  }
  return out;
};
