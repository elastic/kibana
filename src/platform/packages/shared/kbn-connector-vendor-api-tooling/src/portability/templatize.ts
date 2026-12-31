/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp } from 'lodash';
import { isRecord } from '../emulator/schema/schema_walk';
import { fail } from './not_portable';
import type { Placeholders, SampledObject } from './placeholders';

/** The placeholders and sampled values of a run, which `templatize` maps back to inputs. */
export interface TemplateContext {
  readonly placeholders: Placeholders;
  readonly objects: SampledObject[];
}

/** The tokens of a run, longest first, as text: string tokens, and numbers where they stand alone. */
const tokenPattern = (placeholders: Placeholders): RegExp => {
  if (!placeholders.pattern) {
    const tokens = [...placeholders.byToken.keys()].map(String).sort((a, b) => b.length - a.length);
    const escaped = tokens.map((token) => escapeRegExp(token));
    placeholders.pattern =
      escaped.length === 0
        ? /(?!)/g
        : new RegExp(`(?<![0-9A-Za-z])(?:${escaped.join('|')})(?![0-9A-Za-z])`, 'g');
  }
  placeholders.pattern.lastIndex = 0;
  return placeholders.pattern;
};

/** The template of a token, which may be a string or a number. */
export const lookupToken = (placeholders: Placeholders, token: string): string | undefined =>
  placeholders.byToken.get(token) ?? placeholders.byToken.get(Number(token));

const replaceTokens = (value: string, placeholders: Placeholders): string =>
  value.replace(tokenPattern(placeholders), (token) => {
    const templatePath = lookupToken(placeholders, token) ?? token;
    if (templatePath.includes('[]') || templatePath.includes('{}')) {
      fail(`it builds text from part of an input (${templatePath})`, 'template_filter');
    }
    return `{{ ${templatePath} }}`;
  });

/** The first placeholder still in a value, which means the handler changed an input. */
export const leftoverPlaceholder = (
  value: unknown,
  placeholders: Placeholders
): string | undefined => {
  const text = JSON.stringify(value ?? null);
  const match = tokenPattern(placeholders).exec(text) ?? /kbnph[0-9a-z]+q/.exec(text);
  return match?.[0];
};

/**
 * Replaces placeholders by templates. `objects` maps whole sampled values (arrays and free-form
 * objects) to their input. An enum's value is no placeholder: `mergeEnum` finds where it is sent.
 */
export const templatize = (value: unknown, context: TemplateContext, where: string): unknown => {
  const { placeholders, objects } = context;
  if (typeof value === 'string') {
    // A form body sends an array as its items joined with commas, as Kibana's form encoding does.
    const joined =
      where === 'form' &&
      objects.find((entry) => Array.isArray(entry.value) && entry.value.join(',') === value);
    if (joined) {
      return `{{ ${joined.templatePath} }}`;
    }
    const exact = placeholders.byToken.get(value);
    if (exact !== undefined) {
      return `{{ ${exact} }}`;
    }
    // Only the number itself: a longer text such as `5.0` holds the template within a text.
    const number =
      String(Number(value)) === value ? placeholders.byToken.get(Number(value)) : undefined;
    if (where === 'body' && number !== undefined) {
      // A template that is a whole value keeps its input's type, so JSON would hold a number.
      fail(
        `it changes an input before sending it (${number}, a number, into text)`,
        'template_filter'
      );
    }
    return replaceTokens(value, placeholders);
  }
  if (typeof value === 'number' && placeholders.byToken.has(value)) {
    return `{{ ${placeholders.byToken.get(value)} }}`;
  }
  const whole = objects.find(
    (entry) =>
      entry.templatePath !== 'input' &&
      JSON.stringify(entry.value) === JSON.stringify(value) &&
      value !== null &&
      typeof value === 'object'
  );
  if (whole) {
    return `{{ ${whole.templatePath} }}`;
  }
  if (Array.isArray(value)) {
    return value.map((item) => templatize(item, context, where));
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, templatize(nested, context, where)])
    );
  }
  return value;
};
