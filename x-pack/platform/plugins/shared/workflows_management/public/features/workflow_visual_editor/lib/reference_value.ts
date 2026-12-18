/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isReferenceValue } from '@kbn/workflows-yaml';
import type { DataReferenceCatalog, DataReferenceItem } from './build_data_reference_catalog';
import { formatValueReferenceToken, toReferenceIconType } from './build_data_reference_catalog';
import type { ReferenceForm } from './reference_grammar';
import {
  blankQuoted,
  hasFilter,
  rewriteReferenceSpans,
  scanReferenceSpans,
} from './reference_grammar';

export type { ReferenceForm };

export interface WholeReference {
  readonly form: ReferenceForm;
  /** The expression between the delimiters, trimmed (`steps.a.output.hits`, `x | json`). */
  readonly expression: string;
}

/**
 * Parses a value that is exactly one reference, with nothing around it: the engine reads the
 * value form only when the value starts with `${{` and ends with `}}`. Sentences that merely
 * contain references, and values mixing several of them, are not whole references.
 */
export const parseWholeReference = (value: unknown): WholeReference | undefined => {
  if (typeof value !== 'string') return undefined;
  const [span, ...others] = scanReferenceSpans(value);
  if (!span || others.length > 0 || span.start !== 0 || span.end !== value.length) return undefined;
  // An opening inside the expression (outside a string) is not one reference but a broken one.
  if (span.expression === '' || blankQuoted(span.expression).includes('{{')) return undefined;
  return { form: span.form, expression: span.expression };
};

/**
 * Whether the value holds a reference anywhere: a whole one, a Liquid tag, or text with a reference
 * in it (a trailing space, surrounding text). What a field takes from "Data" rather than "Fixed".
 */
export const containsReference = (value: unknown): boolean =>
  isReferenceValue(value) || (typeof value === 'string' && scanReferenceSpans(value).length > 0);

/** Rewrites a whole text-form reference (`{{ x }}`) as the value form (`${{ x }}`). */
export const toValueFormToken = (token: string): string => {
  const reference = parseWholeReference(token);
  return reference ? formatValueReferenceToken(reference.expression) : token;
};

export interface ReferenceInsertion {
  readonly token: string;
  /** The range of the field text the token replaces. */
  readonly from: number;
  readonly to: number;
}

/** Whether `offset` falls between the quotes of a JSON string; only the text before it is read. */
export const isInsideJsonString = (text: string, offset: number): boolean => {
  let inside = false;
  for (let index = 0; index < offset && index < text.length; index++) {
    if (inside && text[index] === '\\') index++;
    else if (text[index] === '"') inside = !inside;
  }
  return inside;
};

/**
 * The value a JSON field's text stands for: what it parses to, or, when it does not parse, a whole
 * `${{ }}` reference, which is a string that the engine reads as the data it points at. That is
 * what a pick into the field stores, so it must read back as a value too.
 */
export const parseJsonDraft = (
  text: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    const trimmed = text.trim();
    return isReferenceValue(trimmed) ? { ok: true, value: trimmed } : { ok: false };
  }
};

/**
 * What to write for a picked reference, and over which range. A field that asks for it
 * (`valueFormWhenWhole`) gets the value form when the pick fills the whole field, i.e. nothing
 * but whitespace is left outside `[start, end)`. The engine reads the value form only when the
 * value starts with `${{` and ends with `}}`, so that pick replaces the whole text, whitespace
 * included. Any other pick stays as picked, over `[start, end)`.
 *
 * In a JSON field (`json`), a pick outside a string is written as a JSON string holding the value
 * form: a bare `{{ }}` is not JSON, and the field would stop parsing. Inside a string the pick is
 * already part of a value, so it stays as picked.
 */
export const referenceInsertion = (
  picked: string,
  text: string,
  start: number,
  end: number,
  valueFormWhenWhole: boolean,
  json: boolean = false
): ReferenceInsertion => {
  if (json && !isInsideJsonString(text, start)) {
    return { token: JSON.stringify(toValueFormToken(picked)), from: start, to: end };
  }
  const fillsField =
    valueFormWhenWhole && `${text.slice(0, start)}${text.slice(end)}`.trim() === '';
  const valueForm = fillsField ? toValueFormToken(picked) : picked;
  return valueForm !== picked
    ? { token: valueForm, from: 0, to: text.length }
    : { token: picked, from: start, to: end };
};

const SINGLE_VALUE_ICON_TYPES: ReadonlySet<string> = new Set([
  'string',
  'number',
  'boolean',
  'date',
]);

/**
 * True when a reference is known to hold a list or record. A filter (`| json`, `| join`) already
 * shapes the data into something else, so those don't count.
 */
export const isContainerReference = (expression: string, typeLabel?: string): boolean => {
  const iconType = toReferenceIconType(typeLabel ?? 'unknown');
  return (iconType === 'array' || iconType === 'object') && !hasFilter(expression);
};

/**
 * True when a reference is known to hold one value (text, number, yes/no or date). A field that
 * needs a list takes it as an entry rather than as the whole value. A filter reshapes the data
 * in ways we don't model, so those don't count.
 */
export const isSingleValueReference = (expression: string, typeLabel?: string): boolean => {
  const iconType = toReferenceIconType(typeLabel ?? 'unknown');
  return SINGLE_VALUE_ICON_TYPES.has(iconType) && !hasFilter(expression);
};

/**
 * Applies the written-form rule to a value that may be anything: a whole reference keeps its
 * type (`${{ }}`), while a reference inside a sentence is text (`{{ }}`), because the value form
 * only works as the whole value.
 */
export const normalizeReferenceForm = (text: string): string => {
  const whole = parseWholeReference(text);
  if (whole) return whole.form === 'text' ? formatValueReferenceToken(whole.expression) : text;
  return rewriteReferenceSpans(text, (span, source) =>
    span.form === 'value' ? source.slice(1) : source
  );
};

/**
 * The written-form rule for a value that is a nested object or list: every text in it is a value of its own. A
 * whole reference in it stays as it was written, and a reference inside a sentence is text. Applied to the JSON
 * text of the whole value, a `${{ }}` in it would not be the whole text and would become `{{ }}`, which changes
 * what the engine reads.
 */
export const normalizeNestedReferenceForms = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return parseWholeReference(value) ? value : normalizeReferenceForm(value);
  }
  if (Array.isArray(value)) return value.map(normalizeNestedReferenceForms);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, normalizeNestedReferenceForms(entry)])
    );
  }
  return value;
};

const COMPARISON_OR_LOGIC = /==|!=|<>|<=|>=|<|>|\s(?:contains|and|or)\s/;

interface TypeIndex {
  /** Type of the first leaf with each path, in catalog order. */
  readonly leaves: ReadonlyMap<string, string>;
  /** Type of the last step or trigger entity with each path. */
  readonly entities: ReadonlyMap<string, string>;
}

const typeIndexes = new WeakMap<DataReferenceCatalog, TypeIndex>();

/** The catalog's paths and types, read once per catalog however many references ask about them. */
const typeIndexOf = (catalog: DataReferenceCatalog): TypeIndex => {
  const cached = typeIndexes.get(catalog);
  if (cached) return cached;
  const leaves = new Map<string, string>();
  const entities = new Map<string, string>();
  const visit = (items: readonly DataReferenceItem[]): void => {
    items.forEach((item) => {
      if (item.isEntity) entities.set(item.path, item.typeLabel);
      else if (!leaves.has(item.path)) leaves.set(item.path, item.typeLabel);
      if (item.children) visit(item.children);
    });
  };
  catalog.groups.forEach((group) => visit(group.items));
  const index = { leaves, entities };
  typeIndexes.set(catalog, index);
  return index;
};

/**
 * Type label of a reference expression, or undefined when it isn't known (the `unknown` icon).
 *
 * - A filter (`| json`, `| size`) reshapes the value in ways we don't model, so it is unknown
 *   rather than the type before the filter.
 * - A comparison or `and` / `or` yields a boolean whatever its operands are, so `a.b != blank`
 *   is boolean even when `a.b` is unknown.
 * - Anything else is a path, looked up in the catalog. Step entities and their undeclared
 *   `output` leaf share a path, so the leaf (the more specific label) wins.
 */
export const lookupReferenceTypeLabel = (
  catalog: DataReferenceCatalog,
  expression: string
): string | undefined => {
  if (hasFilter(expression)) return undefined;
  if (COMPARISON_OR_LOGIC.test(blankQuoted(expression))) return 'boolean';
  const path = expression.trim();
  const { leaves, entities } = typeIndexOf(catalog);
  return leaves.get(path) ?? entities.get(path);
};
