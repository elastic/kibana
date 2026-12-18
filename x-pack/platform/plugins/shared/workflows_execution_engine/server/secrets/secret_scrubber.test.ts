/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSecretScrubber, getSecretMask, SecretScrubbingError } from './secret_scrubber';

const KEY = 'sup3r-s3cret-api-key';

const createScrubber = (secrets: Record<string, string> = { api_key: KEY }) => {
  const scrubber = createSecretScrubber();
  Object.entries(secrets).forEach(([name, value]) => scrubber.add({ value, name }));
  return scrubber;
};

describe('getSecretMask', () => {
  it('names the secret', () => {
    expect(getSecretMask('api_key')).toBe('[secrets.api_key]');
  });

  it('is anonymous without a name', () => {
    expect(getSecretMask()).toBe('***');
  });
});

describe('createSecretScrubber', () => {
  describe('scrubText', () => {
    it('replaces the value with the mask of its secret', () => {
      expect(createScrubber().scrubText(`Bearer ${KEY} twice ${KEY}`)).toBe(
        'Bearer [secrets.api_key] twice [secrets.api_key]'
      );
    });

    it('ignores case', () => {
      expect(createScrubber().scrubText(KEY.toUpperCase())).toBe('[secrets.api_key]');
    });

    it('scrubs Unicode forms whose lowercasing expands code units (e.g. İ) or depends on context (e.g. final Σ)', () => {
      const value = 'secret\u01301234';
      const sigma = 'supersecretΣ';
      const scrubber = createScrubber({ turkish: value, sigma });

      expect(scrubber.scrubText(value)).toBe('[secrets.turkish]');
      expect(scrubber.scrubText(value.normalize('NFD'))).toBe('[secrets.turkish]');
      expect(scrubber.scrubText(value.toLowerCase())).toBe('[secrets.turkish]');
      expect(scrubber.scrubText(`prefix:${sigma}suffix`)).toBe('prefix:[secrets.sigma]suffix');
      expect(scrubber.scrubText('prefix:supersecretσsuffix')).toBe('prefix:[secrets.sigma]suffix');
      expect(scrubber.scrubText('prefix:supersecretς')).toBe('prefix:[secrets.sigma]');
    });

    it('replaces the longest form first, so that none of it is left', () => {
      const scrubber = createScrubber({ short: 'abcdefgh-ijkl', long: 'abcdefgh-ijkl-mnop-qrst' });

      expect(scrubber.scrubText('abcdefgh-ijkl-mnop-qrst')).toBe('[secrets.long]');
    });

    it('names the mask after the first secret added when two have the same value', () => {
      const scrubber = createScrubber({ first: KEY, second: KEY });

      expect(scrubber.scrubText(KEY)).toBe('[secrets.first]');
    });

    it('does not search for a mask it has put in', () => {
      const scrubber = createScrubber({ token_a: 'aaaa-bbbb-cccc', token_b: 'secrets.token_a' });

      expect(scrubber.scrubText('aaaa-bbbb-cccc')).toBe('[secrets.token_a]');
    });

    it('treats the characters of a regular expression and a replacement as text', () => {
      const value = 'a$&b$1.*+?^${}()|[]\\-secret';

      expect(createScrubber({ k: value }).scrubText(`x ${value} y`)).toBe('x [secrets.k] y');
    });

    it('ignores a value shorter than the minimum length of a secret', () => {
      expect(createScrubber({ short: 'abc' }).scrubText('abc')).toBe('abc');
    });

    it('returns the text of a scrubber that holds no value', () => {
      expect(createSecretScrubber().scrubText(KEY)).toBe(KEY);
    });

    it('keeps the text that holds no value', () => {
      expect(createScrubber().scrubText('nothing to see here')).toBe('nothing to see here');
    });
  });

  describe('scrub', () => {
    it('scrubs strings, keys and numbers at any depth, and keeps the rest', () => {
      const scrubber = createScrubber({ api_key: KEY, pin: '12345678901' });
      const date = new Date(0);

      expect(
        scrubber.scrub({
          [KEY]: [{ nested: `a ${KEY}` }],
          pin: 12345678901,
          keep: [1, true, null, undefined, date],
        })
      ).toEqual({
        '[secrets.api_key]': [{ nested: 'a [secrets.api_key]' }],
        pin: '[secrets.pin]',
        keep: [1, true, null, undefined, date],
      });
    });

    it('does not change its argument', () => {
      const value = { a: KEY };

      createScrubber().scrub(value);

      expect(value).toEqual({ a: KEY });
    });

    it('checks Uint8Array and Buffer via UTF-8 and base64 views, copying clean bytes and refusing secrets', () => {
      const scrubber = createScrubber();
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const cleanBuffer = Buffer.from('plain binary payload');
      // Only the slice [offset, end) should be inspected and copied, not adjacent backing bytes.
      const backing = Buffer.concat([Buffer.from(KEY), Buffer.from('clean')]);
      const cleanSlice = new Uint8Array(backing.buffer, backing.byteOffset + KEY.length, 5);

      const scrubbedBytes = scrubber.scrub(pngBytes);
      const scrubbedBuffer = scrubber.scrub(cleanBuffer);
      const scrubbedSlice = scrubber.scrub(cleanSlice);

      expect(scrubbedBytes).toEqual(pngBytes);
      expect(scrubbedBytes).not.toBe(pngBytes);
      expect(Buffer.isBuffer(scrubbedBuffer)).toBe(true);
      expect(scrubbedBuffer).toEqual(cleanBuffer);
      expect(scrubbedBuffer).not.toBe(cleanBuffer);
      expect(scrubbedSlice).toEqual(new Uint8Array(Buffer.from('clean')));

      const offsetSecret = new Uint8Array([0xff, ...Buffer.from(KEY), 0xfe]);
      const base64Secret = new Uint8Array(Buffer.from(Buffer.from(KEY).toString('base64')));
      expect(() => scrubber.scrub(Buffer.from(KEY))).toThrow(SecretScrubbingError);
      expect(() => scrubber.scrub(offsetSecret)).toThrow(SecretScrubbingError);
      expect(() => scrubber.scrub(base64Secret)).toThrow(SecretScrubbingError);
    });

    it.each([
      ['an ArrayBuffer', new ArrayBuffer(8)],
      ['a map', new Map([['k', KEY]])],
      ['an instance of a class', new (class Token {})()],
      ['an error', new Error(KEY)],
      ['a function', () => KEY],
      ['a symbol', Symbol(KEY)],
    ])('refuses %s, which it cannot check', (_, value) => {
      expect(() => createScrubber().scrub({ value })).toThrow(SecretScrubbingError);
    });

    it('refuses a structure that refers to itself', () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;

      expect(() => createScrubber().scrub(circular)).toThrow(SecretScrubbingError);
    });

    it('accepts a value that appears twice without containing itself', () => {
      const shared = { a: KEY };

      expect(createScrubber().scrub([shared, shared])).toEqual([
        { a: '[secrets.api_key]' },
        { a: '[secrets.api_key]' },
      ]);
    });

    it('refuses a structure nested too deeply', () => {
      const deep = Array.from({ length: 200 }).reduce<unknown>((inner) => [inner], KEY);

      expect(() => createScrubber().scrub(deep)).toThrow(SecretScrubbingError);
    });

    it('never puts a value in the message of its error', () => {
      expect(() => createScrubber().scrub({ value: Buffer.from(KEY) })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining(KEY) })
      );
    });
  });

  describe('scrubRecord', () => {
    it('scrubs the record and keeps its type', () => {
      expect(createScrubber().scrubRecord({ a: KEY })).toEqual({ a: '[secrets.api_key]' });
    });

    it('refuses a top-level value that is not a plain record', () => {
      const scrubber = createScrubber();

      expect(() =>
        scrubber.scrubRecord(new Error(KEY) as unknown as Record<string, unknown>)
      ).toThrow(SecretScrubbingError);
      expect(() =>
        scrubber.scrubError({
          type: 'T',
          message: 'm',
          details: new Map([['k', KEY]]) as unknown as Record<string, unknown>,
        })
      ).toThrow(SecretScrubbingError);
    });
  });

  describe('scrubError', () => {
    it('scrubs the type, message and details, and keeps the rest', () => {
      const error = createScrubber().scrubError({
        type: `RequestError_${KEY}`,
        message: `bad ${KEY}`,
        details: { request: { key: KEY } },
        retryable: false,
      });

      expect(error).toEqual({
        type: 'RequestError_[secrets.api_key]',
        message: 'bad [secrets.api_key]',
        details: { request: { key: '[secrets.api_key]' } },
        retryable: false,
      });
    });

    it('has no details when the error has none', () => {
      expect(createScrubber().scrubError({ type: 'T', message: 'm' })).toEqual({
        type: 'T',
        message: 'm',
      });
    });
  });
});
