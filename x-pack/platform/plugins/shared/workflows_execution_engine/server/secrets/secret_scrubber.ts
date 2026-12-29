/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { types } from 'util';
import { SECRET_VALUE_MIN_LENGTH } from '@kbn/secrets';
import type { SerializedError } from '@kbn/workflows';
import { getSecretForms } from './secret_forms';

/** What replaces a value whose secret is not known, such as a string derived from one. */
const UNNAMED_MASK = '***';

/** What replaces the value of a secret, so that a reader can tell which secret was used. */
export const getSecretMask = (name?: string): string =>
  name === undefined ? UNNAMED_MASK : `[secrets.${name}]`;

/** The deepest nesting that is scrubbed. A response is never nested this deeply. */
const MAX_DEPTH = 100;

/**
 * Thrown when a value cannot be checked for secrets. Its message never contains a value, and
 * callers fail the step with it instead of storing what could not be checked.
 */
export class SecretScrubbingError extends Error {
  constructor(reason: string) {
    super(`The result of this step could not be checked for secrets: ${reason}.`);
    this.name = 'SecretScrubbingError';
  }
}

export interface SecretScrubber {
  /**
   * Adds a value to remove. Give the `name` of its secret to mask it with that name. A value
   * shorter than the minimum length of a secret is ignored: it would match unrelated text.
   */
  add(params: { value: string; name?: string }): void;
  scrubText(text: string): string;
  /**
   * Returns a copy of a JSON-like value with every string, key and number that is a value
   * scrubbed. Checks `Uint8Array` (including `Buffer`) through its UTF-8 and base64 views and
   * throws `SecretScrubbingError` if a secret matches, or for anything else it cannot check:
   * a circular or very deep structure, a function, or other non-plain data.
   */
  scrub(value: unknown): unknown;
  /** Like `scrub` for a record, which keeps its type. */
  scrubRecord(record: Record<string, unknown>): Record<string, unknown>;
  scrubError(error: SerializedError): SerializedError;
}

interface Form {
  readonly text: string;
  readonly lowerCase: string;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isPlainRecord = (value: object): value is Record<string, unknown> => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isByteArray = (value: unknown): value is Uint8Array => types.isUint8Array(value);

// Unicode's only locale-independent context-sensitive lowercase mapping is final sigma:
// standalone `Σ` lowercases to `ς` (\u03c2), while mid-word `Σ` lowercases to `σ` (\u03c3).
const foldCase = (text: string): string => text.toLowerCase().replaceAll('\u03c2', '\u03c3');

/**
 * Most text holds no value, and a regular expression that ignores case is slow. Looking for the
 * case-folded forms in the case-folded text is not, so this rules out most of them first. Case
 * differences beyond lower casing (with final sigma folded), such as a long s for an s, are not
 * matched.
 */
const findForms = (forms: readonly Form[], text: string): Form[] => {
  const foldedText = foldCase(text);
  return forms.filter(({ lowerCase }) => foldedText.includes(lowerCase));
};

/** Replaces the forms in one pass, so that a mask is never searched for another form. */
const replaceForms = ({
  text,
  forms,
  maskByLowerCase,
}: {
  text: string;
  forms: readonly Form[];
  maskByLowerCase: ReadonlyMap<string, string>;
}): string => {
  try {
    // The forms are longest first, and the first alternative that matches at a position wins.
    const regex = new RegExp(forms.map((form) => escapeRegExp(form.text)).join('|'), 'giu');
    return text.replace(regex, (match) => maskByLowerCase.get(foldCase(match)) ?? UNNAMED_MASK);
  } catch {
    throw new SecretScrubbingError('a value could not be matched');
  }
};

/**
 * Creates the scrubber of one workflow run. It starts empty and grows as values are added. It is
 * best effort: it finds the forms of `getSecretForms` and nothing else.
 */
export const createSecretScrubber = (): SecretScrubber => {
  // Longest first, so that a form containing another one is replaced as a whole.
  const forms: Form[] = [];
  const seenTexts = new Set<string>();
  // When two secrets have the same value, the first one added names the mask. Naming both would
  // tell a reader that the two secrets are equal.
  const maskByLowerCase = new Map<string, string>();

  const addForm = ({ text, mask }: { text: string; mask: string }): void => {
    const lowerCase = foldCase(text);
    if (!maskByLowerCase.has(lowerCase)) {
      maskByLowerCase.set(lowerCase, mask);
    }
    if (!seenTexts.has(text)) {
      seenTexts.add(text);
      forms.push({ text, lowerCase });
    }
  };

  const add = ({ value, name }: { value: string; name?: string }): void => {
    if (value.length < SECRET_VALUE_MIN_LENGTH) {
      return;
    }
    const mask = getSecretMask(name);
    getSecretForms(value).forEach((text) => {
      addForm({ text, mask });
      const lowerCase = foldCase(text);
      if (lowerCase !== text) {
        addForm({ text: lowerCase, mask });
      }
    });
    forms.sort((first, second) => second.text.length - first.text.length);
  };

  const scrubText = (text: string): string => {
    if (forms.length === 0 || text.length < SECRET_VALUE_MIN_LENGTH) {
      return text;
    }
    const found = findForms(forms, text);
    return found.length === 0 ? text : replaceForms({ text, forms: found, maskByLowerCase });
  };

  const hasSecretText = (text: string): boolean =>
    forms.length > 0 && text.length >= SECRET_VALUE_MIN_LENGTH && findForms(forms, text).length > 0;

  // Byte arrays (e.g. from `base64_decode_bytes` or binary responses) are checked through their
  // UTF-8 and base64 views rather than replaced in place, because masking would corrupt binary
  // payloads. A byte array that holds a secret fails closed.
  const scrubBytes = (value: Uint8Array): Uint8Array => {
    const view = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (hasSecretText(view.toString('utf8')) || hasSecretText(view.toString('base64'))) {
      throw new SecretScrubbingError('binary data contains a secret');
    }
    return Buffer.isBuffer(value) ? Buffer.from(view) : new Uint8Array(view);
  };

  // A number is scrubbed as the text it prints as, and kept as a number if nothing changes.
  const scrubNumber = (value: number | bigint): number | bigint | string => {
    const scrubbed = scrubText(String(value));
    return scrubbed === String(value) ? value : scrubbed;
  };

  // `ancestors` are the objects that contain `value`, to find a structure that contains itself.
  const scrubValue = (value: unknown, ancestors: readonly object[]): unknown => {
    if (typeof value === 'string') {
      return scrubText(value);
    }
    if (typeof value === 'number' || typeof value === 'bigint') {
      return scrubNumber(value);
    }
    if (
      value === null ||
      value === undefined ||
      typeof value === 'boolean' ||
      value instanceof Date
    ) {
      return value;
    }
    if (typeof value !== 'object') {
      throw new SecretScrubbingError(`a value of type ${typeof value} cannot be checked`);
    }
    if (isByteArray(value)) {
      return scrubBytes(value);
    }
    if (ancestors.includes(value)) {
      throw new SecretScrubbingError('the structure refers to itself');
    }
    if (ancestors.length >= MAX_DEPTH) {
      throw new SecretScrubbingError('the structure is nested too deeply');
    }
    const path = [...ancestors, value];
    if (Array.isArray(value)) {
      return value.map((item) => scrubValue(item, path));
    }
    if (!isPlainRecord(value)) {
      throw new SecretScrubbingError('a value that is not plain data cannot be checked');
    }
    return scrubRecord(value, path);
  };

  const scrubRecord = (
    record: Record<string, unknown>,
    ancestors: readonly object[]
  ): Record<string, unknown> => {
    if (typeof record !== 'object' || record === null || !isPlainRecord(record)) {
      throw new SecretScrubbingError('a value that is not plain data cannot be checked');
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [scrubText(key), scrubValue(item, ancestors)])
    );
  };

  return {
    add,
    scrubText,
    scrub: (value) => scrubValue(value, []),
    scrubRecord: (record) => scrubRecord(record, [record]),
    scrubError: ({ type, message, details, retryable }) => ({
      type: scrubText(type),
      message: scrubText(message),
      ...(details ? { details: scrubRecord(details, [details]) } : {}),
      ...(retryable === undefined ? {} : { retryable }),
    }),
  };
};
