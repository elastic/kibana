/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSecretForms } from './secret_forms';

const VALUE = 'p@ss"w/ord+&<é>-1234';

describe('getSecretForms', () => {
  it('includes the value and the forms a service may send back', () => {
    const forms = getSecretForms(VALUE);

    expect(forms).toEqual(
      expect.arrayContaining([
        VALUE,
        VALUE.normalize('NFD'),
        encodeURIComponent(VALUE),
        encodeURI(VALUE),
        new URLSearchParams({ value: VALUE }).toString().slice('value='.length),
        Buffer.from(VALUE).toString('hex'),
        JSON.stringify(VALUE).slice(1, -1),
        'p@ss&quot;w/ord+&amp;&lt;é&gt;-1234',
      ])
    );
  });

  it.each(['NFC', 'NFD', 'NFKC', 'NFKD'])(
    'includes the %s form of a value with a compatibility character',
    (form) => {
      const value = 'Ǆé-token123';

      expect(getSecretForms(value)).toContain(value.normalize(form));
    }
  );

  it.each([0, 1, 2])('finds the base64 of the value after %s bytes', (bytesBefore) => {
    const forms = getSecretForms(VALUE);
    const encoded = Buffer.from(`${'x'.repeat(bytesBefore)}${VALUE}`).toString('base64');

    expect(forms.some((form) => encoded.includes(form))).toBe(true);
  });

  it('includes the full base64 (with padding) and URL-safe base64', () => {
    const value = '??>>??>>??>>-secret';
    const forms = getSecretForms(value);

    expect(forms).toContain(Buffer.from(value).toString('base64'));
    expect(forms).toContain(Buffer.from(value).toString('base64url'));
  });

  it('includes both HTML and XML apostrophe escapes', () => {
    const forms = getSecretForms("o'connor-secret");

    expect(forms).toContain('o&#39;connor-secret');
    expect(forms).toContain('o&apos;connor-secret');
  });

  it('drops a form shorter than the minimum length of a secret', () => {
    const forms = getSecretForms('abcdefgh');

    expect(forms.every((form) => form.length >= 8)).toBe(true);
  });

  it('lists a form once', () => {
    const forms = getSecretForms('plain-value-1');

    expect(new Set(forms).size).toBe(forms.length);
  });
});
