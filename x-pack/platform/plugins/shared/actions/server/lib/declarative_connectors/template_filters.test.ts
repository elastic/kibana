/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  applyTemplateFilters,
  TemplateFilterError,
  tokenizeTemplate,
  usesTemplateFilters,
} from './template_filters';

const run = (template: string, value: unknown): unknown => {
  const [token] = tokenizeTemplate(template);
  if (token.kind !== 'ref') {
    throw new Error('expected a reference');
  }
  return applyTemplateFilters(value, token.filters);
};

describe('tokenizeTemplate', () => {
  it('returns text and reference tokens', () => {
    expect(tokenizeTemplate('a {{ input.x }} b')).toEqual([
      { kind: 'text', text: 'a ', isEscape: false },
      { kind: 'ref', path: 'input.x', optional: false, filters: [], source: '{{ input.x }}' },
      { kind: 'text', text: ' b', isEscape: false },
    ]);
  });

  it('parses chained filters with string and number arguments', () => {
    const [token] = tokenizeTemplate(`{{ input.x? | join(", ") | wrap('<', '>') | upper }}`);
    expect(token).toMatchObject({
      path: 'input.x',
      optional: true,
      filters: [
        { name: 'join', args: [', '] },
        { name: 'wrap', args: ['<', '>'] },
        { name: 'upper', args: [] },
      ],
    });
  });

  it('allows braces inside quoted arguments', () => {
    const [token] = tokenizeTemplate(`{{ input.x | wrap('}}', '{{') }}`);
    expect(token).toMatchObject({ filters: [{ name: 'wrap', args: ['}}', '{{'] }] });
  });

  it('turns the brace escapes into literal text', () => {
    expect(tokenizeTemplate(`{{ '{{' }}x{{ "}}" }}`)).toEqual([
      { kind: 'text', text: '{{', isEscape: true },
      { kind: 'text', text: 'x', isEscape: false },
      { kind: 'text', text: '}}', isEscape: true },
    ]);
  });

  it('leaves single braces alone', () => {
    expect(tokenizeTemplate('{"a": [1]}')).toEqual([
      { kind: 'text', text: '{"a": [1]}', isEscape: false },
    ]);
  });

  it.each([
    ['{{ input.x | nope }}', /unknown filter "nope".*Supported filters: join, json/],
    ['{{ input.x | join }}', /"join" takes 1 argument but received 0/],
    ["{{ input.x | join(',', ';') }}", /"join" takes 1 argument but received 2/],
    ['{{ input.x | upper(1) }}', /"upper" takes 0 arguments but received 1/],
    ['{{ input.x | wrap(1, 2) }}', /argument 1 of "wrap" must be a string/],
    ['{{ input.x | join(input.sep) }}', /must be quoted strings or numbers/],
    ["{{ input.x | join('a' }}", /unterminated|expected "," or "\)"/],
    ['{{ input.x | }}', /expected a filter name/],
    ['{{ input.x upper }}', /expected "\|" before a filter/],
    ['{{ input.x + 1 }}', /expected "\|" before a filter/],
    ["{{ 'hello' }}", /only "\{\{" and "\}\}" can be written as string literals/],
    ['{{ }}', /expected input\.<name>/],
    ['{{ input.x', /Unterminated/],
    ['a }} b', /Unmatched/],
    ['{{{ input.x }}}', /invalid|Too many/],
    ['{{ input.x }}}', /Too many closing braces/],
  ])('refuses %s', (template, message) => {
    expect(() => tokenizeTemplate(template)).toThrow(TemplateFilterError);
    expect(() => tokenizeTemplate(template)).toThrow(message);
  });

  it('does not accept prototype property names as filters', () => {
    expect(() => tokenizeTemplate('{{ input.x | constructor }}')).toThrow(/unknown filter/);
    expect(() => tokenizeTemplate('{{ input.x | toString }}')).toThrow(/unknown filter/);
  });
});

describe('applyTemplateFilters', () => {
  it('joins arrays of scalars', () => {
    expect(run("{{ input.x | join(',') }}", ['a', 2, true])).toBe('a,2,true');
    expect(run("{{ input.x | join(', ') }}", [])).toBe('');
  });

  it('refuses join on a non-array or an array of objects', () => {
    expect(() => run("{{ input.x | join(',') }}", 'a,b')).toThrow(
      /"join" expects an array but received string/
    );
    expect(() => run("{{ input.x | join(',') }}", [{ a: 1 }])).toThrow(TemplateFilterError);
  });

  it('serializes with json', () => {
    expect(run('{{ input.x | json }}', { a: [1, 'b'] })).toBe('{"a":[1,"b"]}');
    expect(run('{{ input.x | json }}', 'hi')).toBe('"hi"');
  });

  it('converts ISO date-times and numbers to epoch values', () => {
    expect(run('{{ input.x | epochSeconds }}', '2024-01-02T03:04:05Z')).toBe(1704164645);
    expect(run('{{ input.x | epochMillis }}', '2024-01-02T03:04:05.678Z')).toBe(1704164645678);
    expect(run('{{ input.x | epochSeconds }}', '2024-01-02T04:04:05+01:00')).toBe(1704164645);
    expect(run('{{ input.x | epochSeconds }}', 1704164645999)).toBe(1704164645);
    expect(run('{{ input.x | epochMillis }}', 1704164645999)).toBe(1704164645999);
  });

  it.each(['yesterday', '2024-01-02', '1704164645', '2024-13-45T00:00:00Z', ''])(
    'refuses epochSeconds for %p',
    (value) => {
      expect(() => run('{{ input.x | epochSeconds }}', value)).toThrow(TemplateFilterError);
    }
  );

  it('refuses epochSeconds for non finite numbers and other types', () => {
    expect(() => run('{{ input.x | epochSeconds }}', Number.NaN)).toThrow(/invalid date/);
    expect(() => run('{{ input.x | epochSeconds }}', 1e20)).toThrow(/invalid date/);
    expect(() => run('{{ input.x | epochSeconds }}', true)).toThrow(/received boolean/);
  });

  it('wraps, lowercases, uppercases and url encodes scalars', () => {
    expect(run("{{ input.x | wrap('{', '}') }}", 'abc')).toBe('{abc}');
    expect(run("{{ input.x | wrap('', '') }}", 5)).toBe('5');
    expect(run('{{ input.x | lower }}', 'AbC')).toBe('abc');
    expect(run('{{ input.x | upper }}', 'AbC')).toBe('ABC');
    expect(run('{{ input.x | urlencode }}', 'a b/c?d')).toBe('a%20b%2Fc%3Fd');
  });

  it('refuses scalar filters on objects and arrays', () => {
    expect(() => run('{{ input.x | lower }}', ['a'])).toThrow(/received array/);
    expect(() => run('{{ input.x | upper }}', null)).toThrow(/received null/);
    expect(() => run('{{ input.x | urlencode }}', {})).toThrow(/received object/);
  });

  it('chains left to right', () => {
    expect(run("{{ input.x | join(',') | upper | wrap('[', ']') }}", ['a', 'b'])).toBe('[A,B]');
    expect(run("{{ input.x | wrap('a', 'b') | upper }}", 'x')).toBe('AXB');
    expect(run("{{ input.x | upper | wrap('a', 'b') }}", 'x')).toBe('aXb');
  });
});

describe('usesTemplateFilters', () => {
  const spec = (request: unknown, testRequest: unknown = { url: 'https://example.com' }) => ({
    actions: { a: { request } },
    test: { request: testRequest },
  });

  it('is false for plain templates', () => {
    expect(
      usesTemplateFilters(spec({ path: '/x/{{ input.a }}', body: { b: '{{ input.b? }}' } }))
    ).toBe(false);
  });

  it('detects filters in any request position', () => {
    expect(usesTemplateFilters(spec({ query: { a: '{{ input.a | lower }}' } }))).toBe(true);
    expect(usesTemplateFilters(spec({ body: { a: [{ b: '{{ input.a | json }}' }] } }))).toBe(true);
    expect(usesTemplateFilters(spec({}, { path: '/{{ input.a | urlencode }}' }))).toBe(true);
  });

  it('detects the literal brace escape', () => {
    expect(usesTemplateFilters(spec({ body: { text: "{{ '{{' }}" } }))).toBe(true);
  });
});
