/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const MAX_INTERACTION_FIELD_LENGTH = 256;
export const MAX_INTERACTION_VALUE_LENGTH = 1024;

/** A column of the panel's ES|QL result: the query that returned it, and its ES|QL type there. */
export interface ResultColumn {
  query: string;
  type: string;
}

/**
 * What a template can ask a click to do. A new action is a new member of `CustomContentInteraction`,
 * a parser in `PARSERS` and a case in the host's `runInteraction`: it does not compile until all
 * three exist.
 */
export interface FilterInteraction {
  action: 'filter';
  /** A column of the panel's current ES|QL result. */
  field: string;
  value: string;
  negate: boolean;
  /** The columns of that name, one for each query that returned one, in the order of the queries. */
  columns: readonly ResultColumn[];
}

export type CustomContentInteraction = FilterInteraction;

export type CustomContentInteractionAction = CustomContentInteraction['action'];

const ATTRIBUTE_PREFIX = 'data-cc-';
// What the reader reads, and so all there is to scope.
const ATTRIBUTE_NAMES = ['action', 'field', 'value', 'op'] as const;
const SCOPED_ATTRIBUTE = new RegExp(
  `${ATTRIBUTE_PREFIX}(?=(?:${ATTRIBUTE_NAMES.join('|')})\\b)`,
  'g'
);
const NONCE_PATTERN = /^[0-9a-f]{8,}$/;

/** A random token for each panel shown. Data cannot know it, so it cannot write a working attribute. */
export const createInteractionNonce = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * Renames `data-cc-action` (and `-field`, `-value`, `-op`) to `data-cc-<nonce>-action` in the
 * template, before any data is filled in. Authors keep writing `data-cc-action` and `readInteraction`
 * reads only the renamed ones, so markup that comes from data cannot act on a click.
 */
export const scopeInteractionAttributes = (template: string, nonce: string): string =>
  template.replace(SCOPED_ATTRIBUTE, `${ATTRIBUTE_PREFIX}${nonce}-`);

/** Whether the filled page has an element that can act on a click: one the author wrote, with this nonce. */
export const hasInteractionElements = (html: string, nonce: string): boolean =>
  NONCE_PATTERN.test(nonce) && html.includes(`${ATTRIBUTE_PREFIX}${nonce}-action`);

// The frame's document is untrusted: a form with `<input name="getAttribute">` would replace the
// method with an element. So the prototype methods are called instead, which also reject a node that
// is not an element (`instanceof` fails across realms).
const getAttribute = (element: Element, name: string): string | null =>
  Element.prototype.getAttribute.call(element, name);

/** Reads an attribute of the clicked element by the name the author wrote, without the prefix. */
type ReadAttribute = (name: (typeof ATTRIBUTE_NAMES)[number]) => string | null;

/** The columns of the panel's ES|QL result, by name. */
export type ResultColumns = ReadonlyMap<string, readonly ResultColumn[]>;

const parseFilter = (
  read: ReadAttribute,
  columns: ResultColumns
): FilterInteraction | undefined => {
  const field = read('field');
  const value = read('value');
  const operator = read('op') ?? 'is';

  if (field === null || value === null) return undefined;
  if (field.length === 0 || field.length > MAX_INTERACTION_FIELD_LENGTH) return undefined;
  if (value.length === 0 || value.length > MAX_INTERACTION_VALUE_LENGTH) return undefined;
  if (operator !== 'is' && operator !== 'is_not') return undefined;
  // A template may only filter on what its own query returned.
  const fieldColumns = columns.get(field);
  if (!fieldColumns) return undefined;

  return {
    action: 'filter',
    field,
    value,
    negate: operator === 'is_not',
    columns: fieldColumns,
  };
};

type Parser<A extends CustomContentInteractionAction> = (
  read: ReadAttribute,
  columns: ResultColumns
) => Extract<CustomContentInteraction, { action: A }> | undefined;

// Typed as a mapped type over the actions, so an action without a parser does not compile.
const PARSERS: { [A in CustomContentInteractionAction]: Parser<A> } = {
  filter: parseFilter,
};

// `in` would also match inherited keys such as `constructor` or `__proto__`.
const isAction = (value: string | null): value is CustomContentInteractionAction =>
  value !== null && Object.prototype.hasOwnProperty.call(PARSERS, value);

export interface ReadInteractionOptions {
  /** The columns the panel's queries returned. */
  columns: ResultColumns;
  /** The token the template was scoped with, see `scopeInteractionAttributes`. */
  nonce: string;
}

/**
 * The interaction a click asks for, or undefined. The content is generated, so every attribute is
 * untrusted: anything invalid is dropped without a trace for the template.
 */
export const readInteraction = (
  target: unknown,
  { columns, nonce }: ReadInteractionOptions
): CustomContentInteraction | undefined => {
  // The token goes into a selector, so it must look like the ones made above.
  if (!NONCE_PATTERN.test(nonce)) return undefined;
  const attribute = (name: string) => `${ATTRIBUTE_PREFIX}${nonce}-${name}`;

  try {
    // Only an enabled button: the prompt asks for one, and some browsers still deliver a click on an
    // element inside a disabled button.
    const element: Element | null = Element.prototype.closest.call(
      target,
      `button[${attribute('action')}]:not(:disabled)`
    );
    if (!element) return undefined;

    const read: ReadAttribute = (name) => getAttribute(element, attribute(name));
    const action = read('action');
    if (!isAction(action)) return undefined;
    return PARSERS[action](read, columns);
  } catch {
    // Not an element (a text node, null, anything else): there is nothing to act on.
    return undefined;
  }
};
