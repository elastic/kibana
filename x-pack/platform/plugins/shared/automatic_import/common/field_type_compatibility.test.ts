/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFieldTypeCompatibility, getFieldValue } from './field_type_compatibility';

describe('getFieldTypeCompatibility', () => {
  it('treats numbers going into keyword as compatible', () => {
    expect(getFieldTypeCompatibility('keyword', [1, 'a', true])).toEqual({
      status: 'compatible',
      failingDocuments: 0,
      totalDocuments: 3,
    });
  });

  it('treats numeric strings and fractions going into long as compatible', () => {
    expect(getFieldTypeCompatibility('long', ['42', 7, 1.5]).status).toBe('compatible');
  });

  it('reports values Elasticsearch would reject as certain failures', () => {
    expect(getFieldTypeCompatibility('short', [['Unknown Generic Log Event']])).toEqual({
      status: 'certain_failure',
      issue: 'not_numeric',
      failingDocuments: 1,
      totalDocuments: 1,
    });
    expect(getFieldTypeCompatibility('double', [true]).issue).toBe('not_numeric');
    expect(getFieldTypeCompatibility('ip', ['nope']).issue).toBe('not_ip');
    expect(getFieldTypeCompatibility('boolean', ['maybe']).issue).toBe('not_boolean');
  });

  it('accepts values Elasticsearch coerces', () => {
    expect(getFieldTypeCompatibility('boolean', [true, 'false', '']).status).toBe('compatible');
    expect(getFieldTypeCompatibility('ip', ['10.0.0.1', '2001:db8::1']).status).toBe('compatible');
    expect(getFieldTypeCompatibility('float', ['1.5', 2]).status).toBe('compatible');
  });

  it('checks booleans the way the convert processor reads them when values are converted', () => {
    expect(getFieldTypeCompatibility('boolean', ['True']).issue).toBe('not_boolean');
    expect(
      getFieldTypeCompatibility('boolean', [true, 'True', 'FALSE'], { isConverted: true }).status
    ).toBe('compatible');
    expect(getFieldTypeCompatibility('boolean', [''], { isConverted: true }).issue).toBe(
      'not_boolean'
    );
  });

  it('checks whole numbers the way the convert processor reads them when values are converted', () => {
    expect(
      getFieldTypeCompatibility('long', ['0.560', '1.0', '1e3', ' 12 ', 1.5, '42'], {
        isConverted: true,
      })
    ).toEqual({
      status: 'certain_failure',
      issue: 'not_integer',
      failingDocuments: 5,
      totalDocuments: 6,
    });
    expect(getFieldTypeCompatibility('integer', ['2.5'], { isConverted: true }).issue).toBe(
      'not_integer'
    );
    expect(getFieldTypeCompatibility('byte', ['1.0'], { isConverted: true }).issue).toBe(
      'not_integer'
    );
    expect(
      getFieldTypeCompatibility('long', ['42', '+7', '-7', '0x1A', 3], { isConverted: true }).status
    ).toBe('compatible');
    expect(getFieldTypeCompatibility('long', ['abc'], { isConverted: true }).issue).toBe(
      'not_numeric'
    );
    expect(getFieldTypeCompatibility('byte', ['300'], { isConverted: true }).issue).toBe(
      'out_of_range'
    );
  });

  it('checks hexadecimal whole numbers against the type range', () => {
    expect(
      getFieldTypeCompatibility('long', ['0xFFFFFFFFFFFFFFFFFF'], { isConverted: true })
    ).toEqual({
      status: 'certain_failure',
      issue: 'out_of_range',
      failingDocuments: 1,
      totalDocuments: 1,
    });
    expect(getFieldTypeCompatibility('byte', ['0x80'], { isConverted: true }).issue).toBe(
      'out_of_range'
    );
    expect(getFieldTypeCompatibility('byte', ['-0x80', '0x7F'], { isConverted: true }).status).toBe(
      'compatible'
    );
  });

  it('checks the range of decimals the mapping truncates', () => {
    expect(getFieldTypeCompatibility('byte', [300.5]).issue).toBe('out_of_range');
    expect(getFieldTypeCompatibility('byte', ['300.5']).issue).toBe('out_of_range');
    expect(getFieldTypeCompatibility('byte', [127.9, '-128.5']).status).toBe('compatible');
    expect(getFieldTypeCompatibility('unsigned_long', [-1.5]).issue).toBe('negative_value');
  });

  it('checks the range of whole numbers with a leading plus sign', () => {
    expect(getFieldTypeCompatibility('byte', ['+128'], { isConverted: true }).issue).toBe(
      'out_of_range'
    );
    expect(getFieldTypeCompatibility('byte', ['+127']).status).toBe('compatible');
  });

  it('reports dates outside the date_nanos range', () => {
    expect(getFieldTypeCompatibility('date_nanos', ['1960-01-01T00:00:00Z']).issue).toBe(
      'out_of_range'
    );
    expect(getFieldTypeCompatibility('date_nanos', ['2300-01-01']).issue).toBe('out_of_range');
    expect(getFieldTypeCompatibility('date_nanos', [-1]).issue).toBe('out_of_range');
    expect(getFieldTypeCompatibility('date_nanos', ['1970-01-01', '2262-04-11']).status).toBe(
      'compatible'
    );
    expect(getFieldTypeCompatibility('date', ['1960-01-01T00:00:00Z']).status).toBe('compatible');
  });

  it('reports malformed IPv6 addresses', () => {
    expect(getFieldTypeCompatibility('ip', ['2001:::1']).issue).toBe('not_ip');
    expect(getFieldTypeCompatibility('ip', ['1::2::3']).issue).toBe('not_ip');
    expect(getFieldTypeCompatibility('ip', ['1:2:3:4:5:6:7:8:9']).issue).toBe('not_ip');
    expect(getFieldTypeCompatibility('ip', ['12345::1']).issue).toBe('not_ip');
    expect(
      getFieldTypeCompatibility('ip', [
        '2001:db8::1',
        '::1',
        '::',
        '1:2:3:4:5:6:7:8',
        '::ffff:10.0.0.1',
        'fe80::1%eth0',
      ]).status
    ).toBe('compatible');
  });

  it('rejects a long non-numeric value quickly', () => {
    const start = Date.now();
    expect(getFieldTypeCompatibility('long', [`${'1'.repeat(50000)}x`]).issue).toBe('not_numeric');
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('reports binary and octal strings, which numeric mappings reject', () => {
    expect(getFieldTypeCompatibility('unsigned_long', ['0b10']).issue).toBe('not_numeric');
    expect(getFieldTypeCompatibility('long', ['0o10']).issue).toBe('not_numeric');
    expect(getFieldTypeCompatibility('double', ['1e3', '.5', '-2.5']).status).toBe('compatible');
  });

  it('only reads hexadecimal values that a convert processor parses', () => {
    expect(getFieldTypeCompatibility('long', ['0x1F']).issue).toBe('not_numeric');
    expect(getFieldTypeCompatibility('double', ['-0x1F']).issue).toBe('not_numeric');
  });

  it('accepts dates in the default strict_date_optional_time or epoch_millis format', () => {
    expect(
      getFieldTypeCompatibility('date', [
        '2024-03-05',
        '2024-03-05T10:15:30Z',
        '2024-03-05T10:15:30.123456789+02:00',
        '1709633730000',
        1709633730000,
      ]).status
    ).toBe('compatible');
    expect(getFieldTypeCompatibility('date_nanos', ['2024-03-05T10:15']).status).toBe('compatible');
  });

  it('reports dates Elasticsearch cannot parse with the default format', () => {
    expect(getFieldTypeCompatibility('date', ['March 5', '2024-03-05'])).toEqual({
      status: 'certain_failure',
      issue: 'not_date',
      failingDocuments: 1,
      totalDocuments: 2,
    });
    expect(getFieldTypeCompatibility('date', ['2024-03-05 10:15:30']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2024-02-30']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2023-02-29']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2024-13-01']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2024-03-05T25:00']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2024-02-29T23:59:59Z']).status).toBe('compatible');
    expect(getFieldTypeCompatibility('date', ['2024-03-05T10:15:30+99:99']).issue).toBe('not_date');
    expect(getFieldTypeCompatibility('date', ['2024-03-05T10:15:30+19:00']).issue).toBe('not_date');
    expect(
      getFieldTypeCompatibility('date', [
        '2024-03-05T10:15:30+05:30',
        '2024-03-05T10:15:30-18:00',
        '2024-03-05T10:15+0100',
      ]).status
    ).toBe('compatible');
    expect(getFieldTypeCompatibility('date', [true]).issue).toBe('not_date');
  });

  it('reports out-of-range values for byte as a certain failure', () => {
    expect(getFieldTypeCompatibility('byte', [300, 1])).toEqual({
      status: 'certain_failure',
      issue: 'out_of_range',
      failingDocuments: 1,
      totalDocuments: 2,
    });
  });

  it('reports out-of-range numeric strings for short as a certain failure', () => {
    expect(getFieldTypeCompatibility('short', ['40000']).status).toBe('certain_failure');
  });

  it('checks exact long and unsigned_long string boundaries', () => {
    expect(getFieldTypeCompatibility('long', ['9223372036854775807']).status).toBe('compatible');
    expect(getFieldTypeCompatibility('long', ['9223372036854775808']).status).toBe(
      'certain_failure'
    );
    expect(getFieldTypeCompatibility('unsigned_long', ['18446744073709551615']).status).toBe(
      'compatible'
    );
    expect(getFieldTypeCompatibility('unsigned_long', ['18446744073709551616']).status).toBe(
      'certain_failure'
    );
  });

  it('reports out-of-range values for float types as a certain failure', () => {
    expect(getFieldTypeCompatibility('half_float', [70000]).issue).toBe('out_of_range');
    expect(getFieldTypeCompatibility('double', [1.5]).status).toBe('compatible');
  });

  it('reports objects going into keyword as a certain failure', () => {
    expect(getFieldTypeCompatibility('keyword', [{ a: 1 }, 'b'])).toEqual({
      status: 'certain_failure',
      issue: 'object_value',
      failingDocuments: 1,
      totalDocuments: 2,
    });
  });

  it('reports differing constant_keyword values as a certain failure', () => {
    expect(getFieldTypeCompatibility('constant_keyword', ['a', 'a', 'b'])).toEqual({
      status: 'certain_failure',
      issue: 'multiple_constant_values',
      failingDocuments: 1,
      totalDocuments: 3,
    });
  });

  it('accepts a single constant_keyword value', () => {
    expect(getFieldTypeCompatibility('constant_keyword', ['a', 'a']).status).toBe('compatible');
  });

  it('checks constant_keyword values across array elements', () => {
    expect(getFieldTypeCompatibility('constant_keyword', [['a', 'b']]).issue).toBe(
      'multiple_constant_values'
    );
    expect(getFieldTypeCompatibility('constant_keyword', [['a', 'a'], 'a']).status).toBe(
      'compatible'
    );
  });

  it('reports negative unsigned_long values as a certain failure', () => {
    expect(getFieldTypeCompatibility('unsigned_long', [-1]).issue).toBe('negative_value');
  });

  it('checks every element of array values', () => {
    expect(getFieldTypeCompatibility('byte', [[1, 300]])).toEqual({
      status: 'certain_failure',
      issue: 'out_of_range',
      failingDocuments: 1,
      totalDocuments: 1,
    });
  });

  it('ignores documents without a value', () => {
    expect(getFieldTypeCompatibility('boolean', [undefined, null, 'true', []])).toEqual({
      status: 'compatible',
      failingDocuments: 0,
      totalDocuments: 1,
    });
  });
});

describe('getFieldValue', () => {
  it('reads nested and dotted keys', () => {
    expect(getFieldValue({ a: { b: { c: 1 } } }, 'a.b.c')).toBe(1);
    expect(getFieldValue({ 'a.b': { c: 2 } }, 'a.b.c')).toBe(2);
    expect(getFieldValue({ a: 1 }, 'a.b')).toBeUndefined();
  });

  it('collects values from arrays of objects', () => {
    const document = { rules: [{ id: 22 }, { id: 443, zone: 'dmz' }] };

    expect(getFieldValue(document, 'rules.id')).toEqual([22, 443]);
    expect(getFieldValue(document, 'rules.zone')).toEqual(['dmz']);
    expect(getFieldValue(document, 'rules.missing')).toBeUndefined();
  });

  it('collects values through nested arrays and dotted keys inside array elements', () => {
    expect(getFieldValue({ a: [{ b: [{ c: 1 }, { c: 2 }] }, { b: { c: 3 } }] }, 'a.b.c')).toEqual([
      1, 2, 3,
    ]);
    expect(getFieldValue({ a: [[{ b: 1 }], [{ b: 2 }]] }, 'a.b')).toEqual([1, 2]);
    expect(getFieldValue({ a: [{ 'b.c': 'x' }] }, 'a.b.c')).toEqual(['x']);
  });

  it('flattens array leaf values from array elements', () => {
    expect(getFieldValue({ a: [{ tags: ['x', 'y'] }, { tags: ['z'] }] }, 'a.tags')).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('returns array leaf values unchanged', () => {
    expect(getFieldValue({ tags: ['x', 'y'] }, 'tags')).toEqual(['x', 'y']);
  });
});
