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

// More places than a request has for one value; each doubles the combinations to try.
const MAX_PLACES = 10;

/** Where `value` is in the text around the templates. */
const placesOf = (text: string, value: string): number[] => {
  const places: number[] = [];
  let start = 0;
  for (const part of text.split(TEMPLATE_PARTS)) {
    if (value !== '' && !TEMPLATE_PARTS.test(part)) {
      for (let at = part.indexOf(value); at !== -1; at = part.indexOf(value, at + value.length)) {
        places.push(start + at);
      }
    }
    start += part.length;
  }
  return places;
};

const replaceAt = (text: string, places: readonly number[], length: number, to: string): string =>
  [...places]
    .reverse()
    .reduce((result, at) => result.slice(0, at) + to + result.slice(at + length), text);

/** Whether a place in the text is free of the templates other enums already have in `templated`. */
const isFreeOf = (
  templated: string,
  enumValues: ReadonlyMap<string, string>
): ((at: number, length: number) => boolean) => {
  const taken: Array<{ from: number; to: number }> = [];
  let start = 0;
  for (const part of templated.split(TEMPLATE_PARTS)) {
    const replaced = TEMPLATE_PARTS.test(part) ? enumValues.get(part.slice(3, -3)) : undefined;
    const end = start + (replaced ?? part).length;
    if (replaced !== undefined) {
      taken.push({ from: start, to: end });
    }
    start = end;
  }
  return (at, length) => taken.every(({ from, to }) => at + length <= from || at >= to);
};

/**
 * The places of an enum's value in a text that change with it: a fixed part of the text, or another
 * enum, may hold the same value. Places another enum already has are left out.
 */
const changingPlaces = (
  sent: string,
  value: string,
  others: ReadonlyArray<{ readonly value: string; readonly sent: unknown }>,
  isFree: (at: number, length: number) => boolean
): number[] | undefined => {
  const places = placesOf(sent, value).filter((at) => isFree(at, value.length));
  if (places.length > MAX_PLACES) {
    return undefined;
  }
  // From all of the places down, so a value that is only ever the enum's is found at once.
  for (let chosen = 2 ** places.length - 1; chosen > 0; chosen--) {
    const candidate = places.filter((_place, index) => Math.floor(chosen / 2 ** index) % 2 === 1);
    if (
      others.every((other) => other.sent === replaceAt(sent, candidate, value.length, other.value))
    ) {
      return candidate;
    }
  }
  return undefined;
};

/** Puts `template` at the places of `sent` in `templated`, which has the templates of other enums. */
const templateAt = (
  templated: string,
  places: readonly number[],
  length: number,
  template: string,
  enumValues: ReadonlyMap<string, string>
): string => {
  let start = 0;
  return templated
    .split(TEMPLATE_PARTS)
    .map((part) => {
      const from = start;
      const replaced = TEMPLATE_PARTS.test(part) ? enumValues.get(part.slice(3, -3)) : undefined;
      start += (replaced ?? part).length;
      const within = places.filter((at) => at >= from && at < start).map((at) => at - from);
      return replaced === undefined ? replaceAt(part, within, length, template) : part;
    })
    .join('');
};

/**
 * One enum: `sent` is the request with the value every run gives it, and `others` with each other
 * value. Where they differ, the request must hold the enum's value itself, whole or within a text;
 * `templated`, which is `sent` with the templates found so far, gets the enum's template there.
 * `enumValues` has the value of each enum that may be among those templates, as text.
 */
export const mergeEnum = (
  templated: unknown,
  sent: unknown,
  { templatePath, value, others }: EnumRuns,
  where: string,
  enumValues: ReadonlyMap<string, string> = new Map()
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
        where,
        enumValues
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
        `${where}.${key}`,
        enumValues
      );
    }
    return merged;
  }
  const template = `{{ ${templatePath} }}`;
  // A query or form sends a number as text, where a template in a JSON body keeps its type.
  const isJson = /^body\b/.test(where);
  const isValue = (candidate: unknown, enumValue: unknown): boolean =>
    candidate === enumValue || (!isJson && candidate === String(enumValue));
  if (isValue(sent, value) && others.every((other) => isValue(other.sent, other.value))) {
    if (!isEqual(templated, sent)) {
      fail(
        `${where}: it sends ${templatePath} or another input, depending on their values`,
        'conditional_value'
      );
    }
    return template;
  }
  if (typeof sent === 'string' && typeof templated === 'string') {
    const text = String(value);
    const places = changingPlaces(
      sent,
      text,
      others.map((other) => ({ value: String(other.value), sent: other.sent })),
      isFreeOf(templated, enumValues)
    );
    if (places && sent === text) {
      // Only a number or boolean the handler made text of gets here.
      fail(`it changes an input before sending it (${templatePath})`, 'template_filter');
    }
    if (places) {
      return templateAt(templated, places, text.length, template, enumValues);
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
const isSameValue = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isSameValue(item, b[index]));
  }
  const isScalar = (value: unknown): boolean => value !== undefined && typeof value !== 'object';
  return isEqual(a, b) || (isScalar(a) && isScalar(b) && String(a) === String(b));
};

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
