/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECRET_VALUE_MIN_LENGTH } from '@kbn/secrets';

/**
 * Base64 turns every three bytes into four characters, counting from the start of the whole
 * string, so a value looks different depending on how many bytes come before it, modulo 3.
 * `filler` is how many bytes of the value's first group belong to what comes before it, and
 * `leading` is how many characters that makes unreliable: they also encode the unknown bytes.
 */
const BASE64_ALIGNMENTS = [
  { filler: 0, leading: 0 },
  { filler: 1, leading: 2 },
  { filler: 2, leading: 3 },
];

/**
 * The value's exact base64 and URL-safe base64, plus the parts of its base64 that are the same
 * wherever the value sits in a longer string.
 */
const getBase64Forms = (value: string): string[] => {
  const bytes = Buffer.from(value, 'utf8');
  const full = bytes.toString('base64');
  const aligned = BASE64_ALIGNMENTS.flatMap(({ filler, leading }) => {
    const shifted = Buffer.concat([Buffer.alloc(filler), bytes]);
    const encoded = shifted.toString('base64').replace(/=+$/, '');
    // When the last group is not full, its last character also encodes the bytes that follow.
    const trailing = shifted.length % 3 === 0 ? 0 : 1;
    const stable = encoded.slice(leading, encoded.length - trailing);
    return [stable, stable.replaceAll('+', '-').replaceAll('/', '_')];
  });
  return [full, full.replace(/=+$/, ''), bytes.toString('base64url'), ...aligned];
};

/** The value as a query value, as a whole URL (which keeps `@`, `+` and `/`), and as form data. */
const getUrlForms = (value: string): string[] => [
  encodeURIComponent(value),
  encodeURI(value),
  new URLSearchParams({ value }).toString().slice('value='.length),
];

const escapeNonAscii = (text: string): string =>
  text.replace(/[^\x20-\x7e]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The value inside a JSON string, as encoders differ: plain, with `\u` escapes, and with `\/`. */
const getJsonForms = (value: string): string[] => {
  const json = JSON.stringify(value).slice(1, -1);
  return [json, escapeNonAscii(json), json.replaceAll('/', '\\/')];
};

/** The value as HTML or XML text, as an error page that repeats a request writes it. */
const getMarkupForms = (value: string): string[] => {
  const common = value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  return [common.replaceAll("'", '&#39;'), common.replaceAll("'", '&apos;')];
};

/** The value in the other Unicode normal forms, as systems that normalize text send it back. */
const getUnicodeForms = (value: string): string[] => [
  value.normalize('NFC'),
  value.normalize('NFD'),
  value.normalize('NFKC'),
  value.normalize('NFKD'),
];

/**
 * Returns the forms in which a service may send a value back, to look for without regard to case.
 * A form shorter than a secret may be is dropped, because it would match unrelated text. A hash
 * of the value, or a part of it, is not found.
 */
export const getSecretForms = (value: string): string[] => {
  const forms = [
    value,
    ...getUnicodeForms(value),
    ...getUrlForms(value),
    ...getBase64Forms(value),
    Buffer.from(value, 'utf8').toString('hex'),
    ...getJsonForms(value),
    ...getMarkupForms(value),
  ];
  return [...new Set(forms.filter((form) => form.length >= SECRET_VALUE_MIN_LENGTH))];
};
