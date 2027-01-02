/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SAMPLE_PREVIEW_COLUMNS,
  SAMPLE_PREVIEW_QUERY,
  SAMPLE_PREVIEW_ROWS,
  SAMPLE_PREVIEW_ROW_COUNT,
} from './sample_preview_data';

const columnIndex = (name: string): number =>
  SAMPLE_PREVIEW_COLUMNS.findIndex((column) => column.name === name);

const valuesOf = (name: string) => SAMPLE_PREVIEW_ROWS.map((row) => row[columnIndex(name)]);

const isString = (value: unknown): boolean => typeof value === 'string';
const isIsoDate = (value: unknown): boolean =>
  isString(value) && new Date(value as string).toISOString() === value;

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const WKT_POINT = /^POINT \(-?\d+(\.\d+)? -?\d+(\.\d+)?\)$/;

const VALUE_CHECKS: Record<string, (value: unknown) => boolean> = {
  date: isIsoDate,
  integer: Number.isInteger,
  long: Number.isInteger,
  double: (value) => typeof value === 'number' && Number.isFinite(value),
  boolean: (value) => typeof value === 'boolean',
  keyword: isString,
  text: (value) => isString(value) || (Array.isArray(value) && value.every(isString)),
  ip: (value) =>
    isString(value) &&
    IPV4.test(value as string) &&
    (value as string).split('.').every((octet) => Number(octet) <= 255),
  geo_point: (value) => isString(value) && WKT_POINT.test(value as string),
};

describe('sample preview data', () => {
  it('has the number of rows the query asks for', () => {
    expect(SAMPLE_PREVIEW_ROW_COUNT).toBe(10);
    expect(SAMPLE_PREVIEW_QUERY).toBe('FROM kibana_sample_data_ecommerce | LIMIT 10');
    expect(SAMPLE_PREVIEW_ROWS).toHaveLength(SAMPLE_PREVIEW_ROW_COUNT);
  });

  it('has exactly 50 unique columns that start with the e-commerce fields', () => {
    const names = SAMPLE_PREVIEW_COLUMNS.map(({ name }) => name);

    expect(names).toHaveLength(50);
    expect(new Set(names).size).toBe(50);
    expect(names.slice(0, 5)).toEqual([
      'order_date',
      'order_id',
      'customer_full_name',
      'customer_gender',
      'email',
    ]);
    expect(names[14]).toBe('type');
    expect(new Set(SAMPLE_PREVIEW_COLUMNS.map(({ type }) => type))).toEqual(
      new Set(Object.keys(VALUE_CHECKS))
    );
  });

  it('has a value per column in every row, matching the column type', () => {
    SAMPLE_PREVIEW_ROWS.forEach((row, rowIndex) => {
      expect(row).toHaveLength(SAMPLE_PREVIEW_COLUMNS.length);
      SAMPLE_PREVIEW_COLUMNS.forEach(({ name, type }, index) => {
        const value = row[index];
        // The only column that is empty for orders without a coupon.
        if (name === 'coupon_code' && value === null) return;
        expect({ rowIndex, name, valid: VALUE_CHECKS[type](value) }).toEqual({
          rowIndex,
          name,
          valid: true,
        });
      });
    });
  });

  it('has unique order ids and orders sorted from newest to oldest over several days', () => {
    expect(new Set(valuesOf('order_id')).size).toBe(SAMPLE_PREVIEW_ROW_COUNT);

    const timestamps = valuesOf('order_date').map((date) => new Date(date as string).getTime());
    timestamps
      .slice(1)
      .forEach((timestamp, index) => expect(timestamp).toBeLessThan(timestamps[index]));

    const days = new Set(valuesOf('order_date').map((date) => (date as string).slice(0, 10)));
    expect(days.size).toBeGreaterThanOrEqual(3);
  });

  it('has consistent days of the week, prices, quantities and currencies', () => {
    SAMPLE_PREVIEW_ROWS.forEach((row) => {
      const [date, , , , , , , , currency, quantity, uniqueProducts, taxless, taxful, day, type] =
        row as [string, ...Array<string | number>];
      const weekday = new Date(date).toLocaleDateString('en-US', {
        weekday: 'long',
        timeZone: 'UTC',
      });

      expect(day).toBe(weekday);
      expect(taxful).toBeGreaterThanOrEqual(taxless as number);
      expect(quantity).toBeGreaterThanOrEqual(uniqueProducts as number);
      expect(['EUR', 'USD']).toContain(currency);
      expect(type).toBe('order');
    });
  });

  it('has product fields that agree with the order totals', () => {
    SAMPLE_PREVIEW_ROWS.forEach((row) => {
      const valueOf = (name: string) => row[columnIndex(name)] as number;
      const taxless = valueOf('products.taxless_price');
      const taxful = valueOf('products.taxful_price');

      expect(valueOf('products.base_price')).toBeGreaterThanOrEqual(taxless);
      expect(taxful).toBeGreaterThanOrEqual(taxless);
      expect(valueOf('products.tax_amount')).toBeCloseTo(taxful - taxless, 2);
      expect(valueOf('taxless_total_price')).toBeGreaterThanOrEqual(
        taxless * valueOf('products.quantity')
      );
      expect(row[columnIndex('sku')]).toBe(row[columnIndex('products.sku')]);
    });
  });

  it('has varied customers and values for the types that render differently', () => {
    expect(new Set(valuesOf('customer_full_name')).size).toBe(SAMPLE_PREVIEW_ROW_COUNT);
    expect(new Set(valuesOf('email')).size).toBe(SAMPLE_PREVIEW_ROW_COUNT);
    expect(new Set(valuesOf('customer_gender'))).toEqual(new Set(['MALE', 'FEMALE']));
    expect(new Set(valuesOf('currency'))).toEqual(new Set(['EUR', 'USD']));
    expect(new Set(valuesOf('is_returning_customer'))).toEqual(new Set([true, false]));
    expect(new Set(valuesOf('client.ip')).size).toBe(SAMPLE_PREVIEW_ROW_COUNT);
  });
});
