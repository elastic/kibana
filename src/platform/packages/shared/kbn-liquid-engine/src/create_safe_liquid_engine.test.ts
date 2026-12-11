/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LiquidOptions } from 'liquidjs';
import { Liquid } from 'liquidjs';
import type { SafeLiquidEngineOptions } from './create_safe_liquid_engine';
import { createSafeLiquidEngine, noopLiquidFs, PARTIAL_TAGS } from './create_safe_liquid_engine';

const ALLOWED_TAGS = ['assign', 'if', 'for', 'unless', 'case', 'capture', 'comment'];

const fileLoadingTemplates = [
  '{% include some/partial %}',
  '{% include "partial.liquid" %}',
  "{% include 'partial.liquid' %}",
  '{% render some/partial %}',
  '{% render "partial.liquid" %}',
  "{% render 'partial.liquid' %}",
  '{% layout layouts/base %}x',
  '{% layout "layouts/base" %}x',
  "{% layout 'layouts/base' %}x",
  '{% liquid\ninclude some/partial\n%}',
  '{% liquid\nrender some/partial\n%}',
];

describe('createSafeLiquidEngine', () => {
  describe('file-loading tags', () => {
    it.each(fileLoadingTemplates)('rejects %s', (template) => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      expect(() => engine.parse(template)).toThrow(/tag .* not found/);
    });

    it.each(fileLoadingTemplates)('rejects %s when rendering asynchronously', async (template) => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      await expect(engine.parseAndRender(template)).rejects.toThrow(/tag .* not found/);
    });

    it.each(PARTIAL_TAGS)('throws when "%s" is in allowedTags', (tag) => {
      expect(() => createSafeLiquidEngine({ allowedTags: [...ALLOWED_TAGS, tag] })).toThrow(
        `The "${tag}" tag loads files and cannot be allowed.`
      );
      expect(() => createSafeLiquidEngine({ allowedTags: new Set([tag]) })).toThrow();
    });
  });

  describe('tag allowlist', () => {
    it('rejects a tag that is not allowlisted', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      expect(() => engine.parse('{% cycle "a", "b" %}')).toThrow(/tag "cycle" not found/);
      expect(() => engine.parse('{% increment x %}')).toThrow(/tag "increment" not found/);
    });

    it('keeps only the allowlisted tags', () => {
      const engine = createSafeLiquidEngine({ allowedTags: new Set(['if', 'for']) });
      expect(Object.keys(engine.tags).sort()).toEqual(['for', 'if']);
    });

    it('rejects every tag when the allowlist is empty, but still renders output', () => {
      const engine = createSafeLiquidEngine({ allowedTags: [] });
      expect(Object.keys(engine.tags)).toEqual([]);
      expect(engine.parseAndRenderSync('{{ a | upcase }}', { a: 'x' })).toBe('X');
      expect(() => engine.parse('{% if true %}y{% endif %}')).toThrow(/tag "if" not found/);
    });

    it('renders allowlisted tags', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      const template = [
        '{% assign greeting = "hi" %}',
        '{% capture name %}{{ who }}{% endcapture %}',
        '{% comment %}ignored{% endcomment %}',
        '{% for item in items %}{{ item }}{% endfor %}',
        '{% if greeting == "hi" %} {{ greeting }} {{ name }}{% endif %}',
        '{% unless false %}!{% endunless %}',
        '{% case 1 %}{% when 1 %}one{% else %}other{% endcase %}',
      ].join('');
      expect(engine.parseAndRenderSync(template, { items: [1, 2], who: 'there' })).toBe(
        '12 hi there!one'
      );
    });

    it('cannot add a tag after the engine is created', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      const { tags } = engine;
      const { assign } = tags;
      expect(() => Liquid.prototype.registerTag.call(engine, 'include', assign)).toThrow(TypeError);
      expect(() => {
        tags.render = assign;
      }).toThrow(TypeError);
      expect(() => engine.parse('{% include x %}')).toThrow(/tag "include" not found/);
      expect(() => engine.parse('{% render x %}')).toThrow(/tag "render" not found/);
    });

    it('lets a caller remove an allowlisted tag', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      delete engine.tags.assign;
      expect(() => engine.parse('{% assign x = 1 %}')).toThrow(/tag "assign" not found/);
    });
  });

  describe('filesystem', () => {
    it('uses a filesystem whose reads throw', async () => {
      const { fs } = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS }).options;
      expect(fs).toBe(noopLiquidFs);
      expect(() => fs.readFileSync('some/partial')).toThrow('some/partial');
      await expect(fs.readFile('some/partial')).rejects.toThrow('some/partial');
      expect(fs.existsSync('some/partial')).toBe(false);
      await expect(fs.exists('some/partial')).resolves.toBe(false);
      expect(fs.containsSync?.('.', 'some/partial')).toBe(false);
      await expect(fs.contains?.('.', 'some/partial')).resolves.toBe(false);
    });

    it('has no template roots and no relative references', () => {
      const { options } = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      expect(options.root).toEqual([]);
      expect(options.partials).toEqual([]);
      expect(options.layouts).toEqual([]);
      expect(options.relativeReference).toBe(false);
      expect(options.dynamicPartials).toBe(false);
      expect(options.ownPropertyOnly).toBe(true);
      expect(options.templates).toBeUndefined();
    });

    it('ignores loading options passed at runtime', () => {
      const callerFs = {
        ...noopLiquidFs,
        readFileSync: jest.fn(() => 'loaded'),
        readFile: jest.fn(async () => 'loaded'),
      };
      // Typed as the full liquidjs options, the way a caller that gets around the types passes them.
      const runtimeOptions: LiquidOptions & Pick<SafeLiquidEngineOptions, 'allowedTags'> = {
        allowedTags: ALLOWED_TAGS,
        fs: callerFs,
        root: ['.'],
        partials: ['.'],
        layouts: ['.'],
        templates: { x: 'y' },
        relativeReference: true,
        dynamicPartials: true,
        ownPropertyOnly: false,
      };
      const engine = createSafeLiquidEngine(runtimeOptions);

      const { options } = engine;
      expect(options.fs).toBe(noopLiquidFs);
      expect(options.root).toEqual([]);
      expect(options.partials).toEqual([]);
      expect(options.layouts).toEqual([]);
      expect(options.templates).toBeUndefined();
      expect(options.relativeReference).toBe(false);
      expect(options.dynamicPartials).toBe(false);
      expect(options.ownPropertyOnly).toBe(true);
      expect(() => engine.parse('{% include x %}')).toThrow(/tag "include" not found/);
      expect(callerFs.readFileSync).not.toHaveBeenCalled();
      expect(callerFs.readFile).not.toHaveBeenCalled();
    });

    it('cannot load a file through the engine API', async () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      await expect(engine.renderFile('some/partial')).rejects.toThrow(/ENOENT/);
      expect(() => engine.renderFileSync('some/partial')).toThrow(/ENOENT/);
      await expect(engine.parseFile('some/partial')).rejects.toThrow(/ENOENT/);
      expect(() => engine.parseFileSync('some/partial')).toThrow(/ENOENT/);
    });
  });

  describe('other options', () => {
    it('passes through options that do not control file loading', () => {
      const engine = createSafeLiquidEngine({
        allowedTags: ALLOWED_TAGS,
        outputEscape: 'escape',
        strictFilters: true,
      });
      expect(engine.parseAndRenderSync('{{ a }}', { a: '<b>' })).toBe('&lt;b&gt;');
      expect(() => engine.parse('{{ a | not_a_filter }}')).toThrow(/undefined filter/);
    });

    it('resolves own properties only', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });
      expect(engine.parseAndRenderSync('{{ a.constructor }}{{ a.__proto__ }}', { a: {} })).toBe('');
    });
  });
});
