/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/public';
import type { FieldFormat } from '@kbn/field-formats-plugin/common';
import type { FlyoutFieldFormat } from './get_flyout_field_format';
import {
  getFlyoutFieldFormat,
  getRawFieldValue,
  isUrlFieldFormat,
} from './get_flyout_field_format';

const createFormatter = (id: string, params: Record<string, unknown> = {}) =>
  ({
    type: { id },
    param: (name: string) => params[name],
  }) as unknown as FieldFormat;

const createDataView = (formatter?: FieldFormat) =>
  ({
    getFormatterForFieldNoDefault: jest.fn().mockReturnValue(formatter),
  }) as unknown as DataView;

describe('getFlyoutFieldFormat', () => {
  it.each(['event.url', 'event.reference'])(
    'should return a link for %s with a url formatter of link type',
    (field) => {
      const formatter = createFormatter('url', { type: 'a' });
      expect(getFlyoutFieldFormat(createDataView(formatter), field)).toEqual({
        kind: 'trustedLink',
      });
    }
  );

  it.each(['event.url', 'event.reference'])(
    'should return undefined for %s without a formatter',
    (field) => {
      expect(getFlyoutFieldFormat(createDataView(), field)).toBeUndefined();
    }
  );

  it.each([
    ['a url template', { urlTemplate: 'https://example.com/{{value}}' }],
    ['a label template', { labelTemplate: 'Open {{value}}' }],
  ])('should apply the url formatter on event.url with %s', (_, params) => {
    const formatter = createFormatter('url', { type: 'a', ...params });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'event.url')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it('should apply another formatter set on event.url', () => {
    const formatter = createFormatter('truncate');
    expect(getFlyoutFieldFormat(createDataView(formatter), 'event.url')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it('should apply a url formatter on a field that opens a flyout', () => {
    const formatter = createFormatter('url', { type: 'a' });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'user.name')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it('should apply a text formatter on a field that opens a flyout', () => {
    const formatter = createFormatter('string', { transform: 'lower' });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'user.name')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it('should return undefined when the saved formatter is no longer registered', () => {
    const dataView = {
      getFormatterForFieldNoDefault: jest.fn(() => {
        throw new Error("Field Format 'removed' not found!");
      }),
    } as unknown as DataView;
    expect(getFlyoutFieldFormat(dataView, 'custom.field')).toBeUndefined();
  });

  it('should return undefined when there is no data view', () => {
    expect(getFlyoutFieldFormat(undefined, 'custom.field')).toBeUndefined();
  });

  it('should return undefined when the field has no explicit formatter', () => {
    expect(getFlyoutFieldFormat(createDataView(), 'custom.field')).toBeUndefined();
  });

  it.each([
    'boolean',
    'bytes',
    'currency',
    'date',
    'date_nanos',
    'duration',
    'number',
    'percent',
    'relative_date',
    'static_lookup',
    'string',
    'truncate',
    'number_range',
    'color',
    'geo_point',
    'histogram',
    'ip',
  ])('should return text for the %s formatter', (id) => {
    const formatter = createFormatter(id);
    expect(getFlyoutFieldFormat(createDataView(formatter), 'custom.field')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it.each(['_source', 'custom', 'plugin_registered'])('should block the %s formatter', (id) => {
    expect(getFlyoutFieldFormat(createDataView(createFormatter(id)), 'custom.field')).toEqual({
      kind: 'blocked',
      formatId: id,
    });
  });

  it.each(['base64', 'lower'])('should apply the %s string transform', (transform) => {
    const formatter = createFormatter('string', { transform });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'custom.field')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it.each([
    ['png', 'data:image/png;base64,{{value}}'],
    ['jpeg', 'data:image/jpeg;base64,{{ value }}'],
    ['gif', 'data:image/gif;base64,{{rawValue}}'],
    ['webp', 'data:image/webp;base64,{{value}}'],
  ])('should return an image for a %s data URI template', (type, urlTemplate) => {
    const formatter = createFormatter('url', { type: 'img', urlTemplate });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'custom.field')).toEqual({
      kind: 'image',
      mimeType: `image/${type}`,
    });
  });

  it.each([
    ['svg', 'data:image/svg+xml;base64,{{value}}'],
    ['external url', 'https://example.com/{{value}}.png'],
    ['no template', undefined],
    ['extra text', 'data:image/png;base64,{{value}}&x=1'],
  ])('should apply the url formatter for an image with %s', (_, urlTemplate) => {
    const formatter = createFormatter('url', { type: 'img', urlTemplate });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'custom.field')).toEqual({
      kind: 'text',
      formatter,
    });
  });

  it.each(['a', 'audio'])('should apply the url formatter of %s type', (type) => {
    const formatter = createFormatter('url', { type });
    expect(getFlyoutFieldFormat(createDataView(formatter), 'custom.field')).toEqual({
      kind: 'text',
      formatter,
    });
  });
});

describe('isUrlFieldFormat', () => {
  it.each([
    ['trusted link', { kind: 'trustedLink' }],
    ['image', { kind: 'image', mimeType: 'image/png' }],
    ['url text', { kind: 'text', formatter: createFormatter('url') }],
  ] as Array<[string, FlyoutFieldFormat]>)('should return true for a %s', (_, format) => {
    expect(isUrlFieldFormat(format)).toBe(true);
  });

  it.each([
    ['text', { kind: 'text', formatter: createFormatter('bytes') }],
    ['blocked', { kind: 'blocked', formatId: 'custom' }],
  ] as Array<[string, FlyoutFieldFormat]>)('should return false for a %s format', (_, format) => {
    expect(isUrlFieldFormat(format)).toBe(false);
  });
});

describe('getRawFieldValue', () => {
  it('should return the raw value when raw and string values line up', () => {
    expect(getRawFieldValue({ 'network.bytes': [10, 20] }, 'network.bytes', 1, ['10', '20'])).toBe(
      20
    );
  });

  it('should support a single non-array raw value', () => {
    expect(getRawFieldValue({ 'network.bytes': 10 }, 'network.bytes', 0, ['10'])).toBe(10);
  });

  it('should fall back to the string value when values do not line up', () => {
    expect(getRawFieldValue({ 'network.bytes': [10] }, 'network.bytes', 1, ['10', '20'])).toBe(
      '20'
    );
  });
});
