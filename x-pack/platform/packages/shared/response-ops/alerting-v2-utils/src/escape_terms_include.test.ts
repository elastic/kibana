/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeTermsInclude, toCaseInsensitiveContainsInclude } from './escape_terms_include';

describe('escapeTermsInclude', () => {
  it('leaves plain input untouched', () => {
    expect(escapeTermsInclude('team-payments')).toBe('team-payments');
  });

  it('escapes characters shared with JavaScript regexp syntax', () => {
    expect(escapeTermsInclude('a.b+c')).toBe('a\\.b\\+c');
    expect(escapeTermsInclude('test[foo')).toBe('test\\[foo');
    expect(escapeTermsInclude('a(b)c|d')).toBe('a\\(b\\)c\\|d');
  });

  it('escapes the Elasticsearch-only regexp operators', () => {
    // These would otherwise produce an unparsable pattern (`<`, `"`) or a
    // silently wrong match (`&`, `~`, `@`, `#`).
    expect(escapeTermsInclude('<')).toBe('\\<');
    expect(escapeTermsInclude('a"b')).toBe('a\\"b');
    expect(escapeTermsInclude('a&b')).toBe('a\\&b');
    expect(escapeTermsInclude('a~b')).toBe('a\\~b');
    expect(escapeTermsInclude('a@b')).toBe('a\\@b');
    expect(escapeTermsInclude('a#b')).toBe('a\\#b');
    expect(escapeTermsInclude('a<b>c')).toBe('a\\<b\\>c');
  });

  it('escapes backslashes', () => {
    expect(escapeTermsInclude('a\\b')).toBe('a\\\\b');
  });

  it('returns an empty string for empty input', () => {
    expect(escapeTermsInclude('')).toBe('');
  });
});

describe('toCaseInsensitiveContainsInclude', () => {
  it('matches the query anywhere in the term, ignoring case', () => {
    expect(toCaseInsensitiveContainsInclude('Db')).toBe('.*[dD][bB].*');
  });

  it('keeps digits and other caseless characters literal', () => {
    expect(toCaseInsensitiveContainsInclude('v2-')).toBe('.*[vV]2-.*');
  });

  it('escapes regexp operators', () => {
    expect(toCaseInsensitiveContainsInclude('a.b"c')).toBe('.*[aA]\\.[bB]\\"[cC].*');
  });

  it('matches non-ASCII letters in either case', () => {
    expect(toCaseInsensitiveContainsInclude('é')).toBe('.*[éÉ].*');
  });

  it('keeps letters whose case maps to several characters literal', () => {
    expect(toCaseInsensitiveContainsInclude('ß')).toBe('.*ß.*');
  });
});
