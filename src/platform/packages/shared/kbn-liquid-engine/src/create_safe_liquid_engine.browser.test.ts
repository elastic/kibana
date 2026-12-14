/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * @jest-environment jsdom
 */

import { Liquid } from 'liquidjs';
import { createSafeLiquidEngine } from './create_safe_liquid_engine';

// Jest resolves liquidjs to its Node build, which reads files from disk. Its browser build reads
// them with XMLHttpRequest, which is what browser code gets, so these tests run against that build.
jest.mock('liquidjs', () => jest.requireActual('liquidjs/dist/liquid.browser.umd.js'));

const ALLOWED_TAGS = ['assign', 'if', 'for'];

const fileLoadingTemplates = [
  '{% include some/partial %}',
  "{% include 'partial.liquid' %}",
  '{% render some/partial %}',
  "{% render 'partial.liquid' %}",
  '{% layout layouts/base %}x',
  "{% layout 'layouts/base' %}x",
  '{% liquid\ninclude some/partial\n%}',
];

describe('createSafeLiquidEngine with the liquidjs browser build', () => {
  let openSpy: jest.SpyInstance;

  beforeEach(() => {
    openSpy = jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {});
    // No request is sent: the asynchronous read fails at once, and the synchronous one sees
    // status 0 and throws.
    jest
      .spyOn(XMLHttpRequest.prototype, 'send')
      .mockImplementation(function (this: XMLHttpRequest) {
        this.onerror?.(new ProgressEvent('error'));
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('a plain liquidjs engine (control)', () => {
    it('reads an included file with XMLHttpRequest', async () => {
      const engine = new Liquid({ dynamicPartials: false, relativeReference: false });

      await expect(engine.parseAndRender('{% include some/partial %}')).rejects.toThrow();
      expect(openSpy).toHaveBeenCalledWith('GET', expect.stringContaining('some/partial'));
    });

    it('reads an included file with XMLHttpRequest when rendering synchronously', () => {
      const engine = new Liquid({ dynamicPartials: false, relativeReference: false });

      expect(() => engine.parseAndRenderSync('{% include some/partial %}')).toThrow();
      expect(openSpy).toHaveBeenCalledWith('GET', expect.stringContaining('some/partial'), false);
    });
  });

  describe('a safe engine', () => {
    it.each(fileLoadingTemplates)('rejects %s without XMLHttpRequest', async (template) => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });

      expect(() => engine.parseAndRenderSync(template)).toThrow(/tag .* not found/);
      await expect(engine.parseAndRender(template)).rejects.toThrow(/tag .* not found/);
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('loads no file through the engine API without XMLHttpRequest', async () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });

      await expect(engine.renderFile('some/partial')).rejects.toThrow(/ENOENT/);
      expect(() => engine.renderFileSync('some/partial')).toThrow(/ENOENT/);
      await expect(engine.parseFile('some/partial')).rejects.toThrow(/ENOENT/);
      expect(() => engine.parseFileSync('some/partial')).toThrow(/ENOENT/);
      expect(openSpy).not.toHaveBeenCalled();
    });

    it('still renders templates', () => {
      const engine = createSafeLiquidEngine({ allowedTags: ALLOWED_TAGS });

      expect(
        engine.parseAndRenderSync('{% for item in items %}{{ item | upcase }}{% endfor %}', {
          items: ['a', 'b'],
        })
      ).toBe('AB');
    });
  });
});
