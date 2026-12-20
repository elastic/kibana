/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  convertHtmlReference,
  HTML_REFERENCE_FORMATS,
  isHtmlReferenceFormat,
} from './convert_html_reference';

const EMPTY_PAGE = '<html><body></body></html>';

describe('convertHtmlReference', () => {
  it('lists the formats of every generator', () => {
    expect(HTML_REFERENCE_FORMATS).toEqual([
      'threatq-html',
      'duo-html',
      'otx-html',
      'servicenow-html',
      'servicenow-markdown',
      'abuseipdb-html',
    ]);
    expect(isHtmlReferenceFormat('otx-html')).toBe(true);
    expect(isHtmlReferenceFormat('openapi')).toBe(false);
  });

  it.each([
    ['threatq-html', /Aglio API reference/],
    ['duo-html', /Duo API reference/],
    ['otx-html', /raml2html API reference/],
    ['servicenow-html', /ServiceNow API reference/],
    ['servicenow-markdown', /ServiceNow API reference/],
    ['abuseipdb-html', /Slate API reference/],
  ] as const)('converts %s with its generator', (format, error) => {
    expect(() => convertHtmlReference({ format, html: EMPTY_PAGE })).toThrow(error);
  });
});
