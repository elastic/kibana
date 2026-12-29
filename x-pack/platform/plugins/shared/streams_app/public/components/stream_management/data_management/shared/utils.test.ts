/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRequestPreviewCodeContent, recalcColumnWidths } from './utils';

describe('buildRequestPreviewCodeContent()', () => {
  it('returns only method and url when body is not provided', () => {
    expect(
      buildRequestPreviewCodeContent({
        method: 'POST',
        url: '/streams/_simulate',
      })
    ).toBe('POST kbn:/streams/_simulate');

    expect(
      buildRequestPreviewCodeContent({
        method: 'GET',
        url: '/streams',
        body: null,
      })
    ).toBe('GET kbn:/streams');
  });

  it('does not double-prefix urls that already include kbn:', () => {
    expect(
      buildRequestPreviewCodeContent({
        method: 'GET',
        url: 'kbn:/api/streams',
      })
    ).toBe('GET kbn:/api/streams');
  });

  it('includes formatted body when provided', () => {
    const result = buildRequestPreviewCodeContent({
      method: 'PUT',
      url: '/streams/logs-foo',
      body: { processing: ['step1'] },
    });

    expect(result).toBe(`PUT kbn:/streams/logs-foo
{
  "processing": [
    "step1"
  ]
}`);
  });
});

describe('recalcColumnWidths()', () => {
  const visibleColumns = ['a', 'b', 'c'];

  it('sets the width of the resized column', () => {
    expect(
      recalcColumnWidths({ columnId: 'a', width: 120, prevWidths: {}, visibleColumns })
    ).toEqual({ a: 120 });
  });

  it('removes the width of a column that is reset', () => {
    expect(
      recalcColumnWidths({
        columnId: 'a',
        width: undefined,
        prevWidths: { a: 120, b: 80 },
        visibleColumns,
      })
    ).toEqual({ b: 80 });
  });

  it('leaves the last visible column without a width when every column has one', () => {
    expect(
      recalcColumnWidths({
        columnId: 'c',
        width: 200,
        prevWidths: { a: 120, b: 80 },
        visibleColumns,
      })
    ).toEqual({ a: 120, b: 80 });
  });

  it('does not change the widths it was given', () => {
    const prevWidths = { a: 120 };
    recalcColumnWidths({ columnId: 'b', width: 80, prevWidths, visibleColumns });
    expect(prevWidths).toEqual({ a: 120 });
  });
});
