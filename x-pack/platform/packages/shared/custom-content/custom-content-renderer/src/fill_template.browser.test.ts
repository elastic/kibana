/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * @jest-environment jsdom
 */

import { Liquid } from 'liquidjs';
import { fillTemplate } from './fill_template';

// Jest resolves liquidjs to its Node build, which reads files from disk. Its browser build reads
// them with XMLHttpRequest, which is what browser code gets, so these tests run against that build.
jest.mock('liquidjs', () => jest.requireActual('liquidjs/dist/liquid.browser.umd.js'));

describe('fillTemplate with the liquidjs browser build', () => {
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

  it('a plain liquidjs engine reads an included file with XMLHttpRequest (control)', () => {
    const engine = new Liquid({ dynamicPartials: false, relativeReference: false });

    expect(() => engine.parseAndRenderSync('{% include some/partial %}')).toThrow();
    expect(openSpy).toHaveBeenCalledWith('GET', expect.stringContaining('some/partial'), false);
  });

  it.each([
    '{% include some/partial %}',
    "{% include 'partial.liquid' %}",
    '{% render some/partial %}',
    '{% layout layouts/base %}x',
    '{% liquid\ninclude some/partial\n%}',
  ])('rejects %s without XMLHttpRequest', async (template) => {
    await expect(fillTemplate(template, [], [])).rejects.toThrow(/tag .* not found/);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('still renders templates', async () => {
    await expect(
      fillTemplate(
        '{% for row in rows %}{{ row["host"].value }}{% endfor %}',
        [{ name: 'host', type: 'keyword' }],
        [['web-1']]
      )
    ).resolves.toBe('web-1');
  });
});
