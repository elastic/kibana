/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderTemplateValue, TemplateRenderError } from './render_template';

const context = {
  input: {
    flag: false,
    count: 90,
    tags: ['a', 'b'],
    ip: '1.2.3.4',
    keep: 'yes',
    nested: { city: 'Austin' },
  },
  config: { baseUrl: 'https://api.example' },
};

describe('renderTemplateValue', () => {
  it('returns the raw value for an exact template', () => {
    expect(renderTemplateValue('{{ input.flag }}', context)).toBe(false);
    expect(renderTemplateValue('{{ input.count }}', context)).toBe(90);
    expect(renderTemplateValue('{{ input.tags }}', context)).toEqual(['a', 'b']);
  });

  it('stringifies embedded templates', () => {
    expect(renderTemplateValue('ip {{ input.ip }}', context)).toBe('ip 1.2.3.4');
    expect(renderTemplateValue('n={{ input.count }}', context)).toBe('n=90');
  });

  it('drops explicitly optional undefined object entries', () => {
    expect(
      renderTemplateValue({ keep: '{{ input.keep }}', drop: '{{ input.missing? }}' }, context)
    ).toEqual({ keep: 'yes' });
  });

  it('renders nested objects', () => {
    expect(
      renderTemplateValue(
        { outer: { inner: '{{ config.baseUrl }}', city: '{{ input.nested.city }}' } },
        context
      )
    ).toEqual({ outer: { inner: 'https://api.example', city: 'Austin' } });
  });

  it('throws TemplateRenderError for an unsafe path segment', () => {
    expect(() => renderTemplateValue('{{ input.__proto__.x }}', context)).toThrow(
      TemplateRenderError
    );
  });

  it('throws when an embedded template value is missing', () => {
    expect(() => renderTemplateValue('ip {{ input.missing }}', context)).toThrow(
      TemplateRenderError
    );
  });

  it('throws when a required exact object template does not resolve', () => {
    expect(() =>
      renderTemplateValue({ drop: '{{ input.missing }}', keep: 'yes' }, context)
    ).toThrow(TemplateRenderError);
  });

  it('drops an exact optional template that does not resolve', () => {
    expect(renderTemplateValue({ drop: '{{ input.missing? }}', keep: 'yes' }, context)).toEqual({
      keep: 'yes',
    });
  });

  it('throws when the template root is not input or config', () => {
    expect(() => renderTemplateValue('{{ foo.bar }}', context)).toThrow(TemplateRenderError);
  });

  describe('conditional values', () => {
    const ctx = {
      input: { description: 'Hello', dryRun: true, off: false, level: 'high' },
      config: { beta: true },
    };

    it('$ifSet keeps the rendered value when the input is set', () => {
      expect(
        renderTemplateValue(
          { a: { $ifSet: 'input.description', value: { text: '{{ input.description }}' } } },
          ctx
        )
      ).toEqual({ a: { text: 'Hello' } });
    });

    it('$ifSet drops the key when the input is unset', () => {
      expect(
        renderTemplateValue({ a: 1, b: { $ifSet: 'input.missing', value: 'x' } }, ctx)
      ).toEqual({ a: 1 });
    });

    it('$ifSet falls back through nested defaults, and drops the key when none is set', () => {
      const location = {
        $ifSet: 'input.location',
        value: '{{ input.location }}',
        default: {
          $ifSet: 'config.location',
          value: '{{ config.location }}',
        },
      };
      const render = (input: Record<string, unknown>, config: Record<string, unknown>) =>
        renderTemplateValue({ location }, { input, config });
      expect(render({ location: 'EU' }, { location: 'US' })).toEqual({ location: 'EU' });
      expect(render({}, { location: 'US' })).toEqual({ location: 'US' });
      expect(render({}, {})).toEqual({});
    });

    it('$when includes the value only when true', () => {
      expect(renderTemplateValue({ q: { $when: 'input.dryRun', value: 'All' } }, ctx)).toEqual({
        q: 'All',
      });
      expect(renderTemplateValue({ q: { $when: 'input.off', value: 'All' } }, ctx)).toEqual({});
      expect(renderTemplateValue({ q: { $when: 'input.missing', value: 'All' } }, ctx)).toEqual({});
      expect(renderTemplateValue({ q: { $when: 'config.beta', value: 'All' } }, ctx)).toEqual({
        q: 'All',
      });
    });

    it('$switch chooses a case, then the default, then drops', () => {
      const node = { $switch: 'input.level', cases: { high: 'H', low: 'L' }, default: 'D' };
      expect(renderTemplateValue({ s: node }, ctx)).toEqual({ s: 'H' });
      expect(renderTemplateValue({ s: node }, { ...ctx, input: { level: 'mid' } })).toEqual({
        s: 'D',
      });
      expect(
        renderTemplateValue({ s: { $switch: 'input.level', cases: { low: 'L' } } }, ctx)
      ).toEqual({});
    });

    it('drops array elements and keeps the rest in order', () => {
      expect(
        renderTemplateValue(
          [1, { $when: 'input.off', value: 2 }, { $ifSet: 'input.level', value: 3 }],
          ctx
        )
      ).toEqual([1, 3]);
    });

    it('drops the whole value when the body itself is conditional', () => {
      expect(renderTemplateValue({ $ifSet: 'input.missing', value: 1 }, ctx)).toBeUndefined();
    });

    it('nests conditionals inside branches and renders templates in them', () => {
      expect(
        renderTemplateValue(
          {
            o: {
              $when: 'input.dryRun',
              value: {
                inner: { $ifSet: 'input.missing', value: 'x' },
                kept: { $switch: 'input.level', cases: { high: '{{ input.description }}!' } },
              },
            },
          },
          ctx
        )
      ).toEqual({ o: { kept: 'Hello!' } });
    });

    it('only renders the selected branch', () => {
      expect(
        renderTemplateValue(
          { s: { $switch: 'input.level', cases: { high: 'ok', low: '{{ input.nope }}' } } },
          ctx
        )
      ).toEqual({ s: 'ok' });
    });

    it('keeps `{{ input.x? }}` working inside a selected value', () => {
      expect(
        renderTemplateValue(
          { o: { $when: 'input.dryRun', value: { a: '{{ input.missing? }}', b: 1 } } },
          ctx
        )
      ).toEqual({ o: { b: 1 } });
    });

    it('treats other $-prefixed keys as ordinary data', () => {
      expect(renderTemplateValue({ $filter: "name eq '{{ input.level }}'" }, ctx)).toEqual({
        $filter: "name eq 'high'",
      });
    });

    it('rejects malformed nodes and response conditions at render time', () => {
      expect(() => renderTemplateValue({ a: { $ifSet: 'input.x' } }, ctx)).toThrow(
        TemplateRenderError
      );
      expect(() => renderTemplateValue({ a: { $ifSet: 'response.x', value: 1 } }, ctx)).toThrow(
        /Conditions cannot read the response/
      );
      expect(() => renderTemplateValue({ a: { $when: 'input.level', value: 1 } }, ctx)).toThrow(
        /must resolve to a boolean/
      );
    });
  });
});
