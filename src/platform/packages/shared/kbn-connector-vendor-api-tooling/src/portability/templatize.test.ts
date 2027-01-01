/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { normalizeCall } from './normalize_call';
import { markOptional, mergeBooleans, overlay } from './merge_runs';
import { Placeholders } from './placeholders';
import { templatize } from './templatize';
import { toResponse } from './to_response';
import { responseValue } from './recording_client';

describe('templatize', () => {
  it('replaces each placeholder by the template of its input', () => {
    const placeholders = new Placeholders();
    const name = placeholders.string('input.name');
    const limit = placeholders.number('input.limit');
    const context = { placeholders, objects: [] };
    expect(templatize({ q: name, n: limit, path: `/x/${name}/y` }, context, 'query')).toEqual({
      q: '{{ input.name }}',
      n: '{{ input.limit }}',
      path: '/x/{{ input.name }}/y',
    });
  });

  it('replaces a whole sampled array by its input', () => {
    const placeholders = new Placeholders();
    const items = [placeholders.string('input.ids[]'), placeholders.string('input.ids[]')];
    const context = {
      placeholders,
      objects: [{ value: items, templatePath: 'input.ids' }],
    };
    expect(templatize({ ids: items }, context, 'query')).toEqual({
      ids: '{{ input.ids }}',
    });
    expect(templatize(items.join(','), context, 'form')).toBe('{{ input.ids }}');
  });

  it('leaves out of a template the text built from part of an input', () => {
    const placeholders = new Placeholders();
    const item = placeholders.string('input.ids[]');
    expect(() => templatize(`id-${item}`, { placeholders, objects: [] }, 'query')).toThrow(
      'it builds text from part of an input (input.ids[])'
    );
  });
});

describe('normalizeCall', () => {
  it('splits the URL from its query and parses a JSON, text or form body', () => {
    const base = { method: 'POST', url: 'https://x.test/a?b=1', params: { c: 2, d: undefined } };
    expect(normalizeCall({ ...base, data: '{"k":1}' })).toMatchObject({
      url: 'https://x.test/a',
      query: { b: '1', c: 2 },
      body: { k: 1 },
      bodyType: undefined,
    });
    expect(normalizeCall({ ...base, data: 'plain' })).toMatchObject({
      body: 'plain',
      bodyType: 'text',
    });
    expect(normalizeCall({ ...base, data: new URLSearchParams({ a: 'b' }) })).toMatchObject({
      body: { a: 'b' },
      bodyType: 'form',
    });
  });

  it('keeps every value of a repeated search parameter', () => {
    const params = new URLSearchParams([
      ['worker', 'a'],
      ['worker', 'b'],
      ['limit', '5'],
    ]);
    const call = { method: 'GET', url: 'https://x.test/a', params } as never;
    expect(normalizeCall(call).query).toEqual({ worker: ['a', 'b'], limit: '5' });
  });

  it('refuses a body the format has no form for', () => {
    expect(() => normalizeCall({ method: 'POST', url: 'https://x.test', data: 5 })).toThrow(
      'it sends a Number body'
    );
    expect(() =>
      normalizeCall({ method: 'POST', url: 'https://x.test', data: new FormData() })
    ).toThrow('it sends a FormData body');
  });
});

describe('merging runs', () => {
  it('turns a value that follows a boolean into its template', () => {
    expect(mergeBooleans({ on: 'true' }, { on: 'false' }, 'input.on', 'body')).toEqual({
      on: '{{ input.on }}',
    });
    expect(() => mergeBooleans({ a: 1 }, {}, 'input.on', 'body')).toThrow(
      'body: it sends "a" only when input.on is true'
    );
  });

  it('lays the templates over the request, and marks what only some inputs send optional', () => {
    expect(overlay({ a: 'x', b: 'y' }, { a: '{{ input.a }}', b: 'y' })).toEqual({
      a: '{{ input.a }}',
      b: 'y',
    });
    const none = () => undefined;
    expect(
      markOptional({ a: '{{ input.a }}', b: 'fixed' }, { b: 'fixed' }, 'query', none, [])
    ).toEqual({
      a: '{{ input.a? }}',
      b: 'fixed',
    });
    expect(() => markOptional({ a: 'fixed' }, {}, 'query', none, [])).toThrow(
      'query.a: it sends this only when an optional input is set'
    );
  });

  it("keeps a template whose input's own default is what the required-only run sent", () => {
    const inputOf = (templatePath: string) => (templatePath === 'input.limit' ? 50 : undefined);
    const full = { limit: '{{ input.limit }}', text: 'top {{ input.limit }}' };
    expect(markOptional(full, { limit: '50', text: 'top 50' }, 'query', inputOf, [])).toEqual(full);
  });

  it('keeps a template of a whole object that leaves out its optional fields', () => {
    const minimal = { filter: { id: '{{ input.filter.id }}' } };
    expect(
      markOptional({ filter: '{{ input.filter }}' }, minimal, 'body', () => minimal.filter, [])
    ).toEqual({ filter: '{{ input.filter }}' });
  });

  it('refuses a whole body that is only sent when an optional input is set', () => {
    expect(() => markOptional('{{ input.items }}', undefined, 'body', () => undefined, [])).toThrow(
      'body: it sends this only when an optional input is set'
    );
  });

  it("collects a handler's own fallbacks for inputs that are left out", () => {
    const full = { limit: '{{ input.limit }}', at: ['{{ input.location }}'] };
    const handlerDefaults: string[] = [];
    const minimal = { limit: 50, at: ['{{ config.location }}'] };
    expect(markOptional(full, minimal, 'body', () => undefined, handlerDefaults)).toEqual(full);
    expect(handlerDefaults).toEqual([
      'input.limit falls back to 50',
      'input.location falls back to config.location',
    ]);
  });

  it.each([
    ['a value that depends on an input', { a: 'x' }, { a: 'y' }, 'body.a: it sends a different'],
    ['a field only sent without an input', {}, { a: 1 }, 'body.a: it sends this only when an opt'],
  ])('refuses %s', (_name, full, minimal, message) => {
    expect(() => markOptional(full, minimal, 'body', () => undefined, [])).toThrow(message);
  });
});

describe('toResponse', () => {
  it('maps what the handler returns to a data path and output key', () => {
    const reads = new Set<string>();
    const data = responseValue(reads, 'data', false) as {
      items: object;
      a: { b: object; c: object };
    };
    expect(toResponse(data)).toEqual({ response: undefined, reshaped: false });
    expect(toResponse(data.items)).toEqual({ response: { dataPath: 'items' }, reshaped: false });
    expect(toResponse({ found: data.items })).toEqual({
      response: { dataPath: 'items', outputKey: 'found' },
      reshaped: false,
    });
    expect(toResponse({ x: data.a.b, y: data.a.c })).toEqual({
      response: { dataPath: 'a' },
      reshaped: true,
    });
    expect(toResponse('text')).toEqual({ response: undefined, reshaped: true });
  });
});
