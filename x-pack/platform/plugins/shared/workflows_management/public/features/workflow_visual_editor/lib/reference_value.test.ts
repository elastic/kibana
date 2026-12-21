/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataReferenceCatalog, DataReferenceItem } from './build_data_reference_catalog';
import {
  isContainerReference,
  isInsideJsonString,
  isSingleValueReference,
  lookupReferenceTypeLabel,
  normalizeReferenceForm,
  parseWholeReference,
  referenceInsertion,
  toValueFormToken,
} from './reference_value';

describe('parseWholeReference', () => {
  it('parses a whole text-form and value-form reference', () => {
    expect(parseWholeReference('{{ steps.a.output.hits }}')).toEqual({
      form: 'text',
      expression: 'steps.a.output.hits',
    });
    expect(parseWholeReference('${{ steps.a.output.hits | json }}')).toEqual({
      form: 'value',
      expression: 'steps.a.output.hits | json',
    });
  });

  it('rejects sentences, several spans, Liquid tags and non-strings', () => {
    expect(parseWholeReference('Found {{ a }} alerts')).toBeUndefined();
    expect(parseWholeReference('{{ a }} and {{ b }}')).toBeUndefined();
    expect(parseWholeReference('{% if a %}x{% endif %}')).toBeUndefined();
    expect(parseWholeReference(3)).toBeUndefined();
    expect(parseWholeReference(undefined)).toBeUndefined();
  });
});

describe('toValueFormToken', () => {
  it('rewrites a whole text-form token and leaves anything else alone', () => {
    expect(toValueFormToken('{{ steps.a.output }}')).toBe('${{ steps.a.output }}');
    expect(toValueFormToken('already ${{ x }} here')).toBe('already ${{ x }} here');
  });
});

describe('referenceInsertion', () => {
  const picked = '{{ steps.a.output.ok }}';
  const valueForm = '${{ steps.a.output.ok }}';

  it('writes the value form when the pick fills the whole field', () => {
    expect(referenceInsertion(picked, '', 0, 0, true)).toEqual({
      token: valueForm,
      from: 0,
      to: 0,
    });
  });

  it('replaces the whitespace around the pick, which the engine would read as text', () => {
    expect(referenceInsertion(picked, '   ', 1, 1, true)).toEqual({
      token: valueForm,
      from: 0,
      to: 3,
    });
    expect(referenceInsertion(picked, '\n  ', 3, 3, true)).toEqual({
      token: valueForm,
      from: 0,
      to: 3,
    });
  });

  it('counts the text a pick replaces as not there', () => {
    expect(referenceInsertion(picked, '${{ x }}', 0, 8, true)).toEqual({
      token: valueForm,
      from: 0,
      to: 8,
    });
    expect(referenceInsertion(picked, '{{', 0, 2, true)).toEqual({
      token: valueForm,
      from: 0,
      to: 2,
    });
  });

  it('keeps the text form next to other text', () => {
    expect(referenceInsertion(picked, 'status : ', 9, 9, true)).toEqual({
      token: picked,
      from: 9,
      to: 9,
    });
    expect(referenceInsertion(picked, 'a and b', 2, 5, true)).toEqual({
      token: picked,
      from: 2,
      to: 5,
    });
  });

  it('keeps the text form when the field does not ask for the value form', () => {
    expect(referenceInsertion(picked, ' ', 1, 1, false)).toEqual({ token: picked, from: 1, to: 1 });
  });

  it('leaves anything that is not a whole reference alone', () => {
    expect(referenceInsertion('plain text', ' ', 1, 1, true)).toEqual({
      token: 'plain text',
      from: 1,
      to: 1,
    });
  });
});

describe('lookupReferenceTypeLabel', () => {
  const item = (overrides: Partial<DataReferenceItem>): DataReferenceItem => ({
    path: 'p',
    label: 'p',
    typeLabel: 'string',
    drillable: false,
    originLabel: 'test',
    ...overrides,
  });
  const catalog: DataReferenceCatalog = {
    groups: [
      {
        id: 'steps',
        label: 'Steps',
        description: '',
        emptyMessage: '',
        items: [
          item({
            path: 'steps.a.output',
            label: 'a',
            typeLabel: 'object',
            isEntity: true,
            drillable: true,
            children: [item({ path: 'steps.a.output', label: 'output', typeLabel: 'unknown' })],
          }),
          item({ path: 'steps.b.output.hits', typeLabel: 'array' }),
        ],
      },
    ],
  } as unknown as DataReferenceCatalog;

  it('prefers the leaf over the step entity that shares its path', () => {
    expect(lookupReferenceTypeLabel(catalog, 'steps.a.output')).toBe('unknown');
  });

  it('returns undefined for paths the catalog does not know', () => {
    expect(lookupReferenceTypeLabel(catalog, 'inputs.nope')).toBeUndefined();
  });

  it('says unknown once a filter reshapes the value, instead of the type before the filter', () => {
    // `hits` is a list, but `| json` makes it a string and `| size` a number.
    expect(lookupReferenceTypeLabel(catalog, 'steps.b.output.hits')).toBe('array');
    expect(lookupReferenceTypeLabel(catalog, 'steps.b.output.hits | json')).toBeUndefined();
    expect(lookupReferenceTypeLabel(catalog, 'steps.b.output.hits | size')).toBeUndefined();
  });

  it('types a comparison or a logical combination as boolean, whatever its operands are', () => {
    [
      'inputs.nope != blank',
      'inputs.nope == 5',
      'steps.b.output.hits >= 3',
      'steps.b.output.hits < 3',
      'steps.b.output.hits contains 2',
      'inputs.a != blank and inputs.b != blank',
      'inputs.a == blank or inputs.b == blank',
    ].forEach((expression) => {
      expect(lookupReferenceTypeLabel(catalog, expression)).toBe('boolean');
    });
  });

  it('ignores operators and pipes inside quoted text', () => {
    // A plain path whose quoted key happens to contain an operator is still just a path.
    expect(lookupReferenceTypeLabel(catalog, "inputs['a == b']")).toBeUndefined();
    expect(lookupReferenceTypeLabel(catalog, "steps.b.output.hits['x | y']")).toBeUndefined();
    // A comparison against a quoted string is still a comparison.
    expect(lookupReferenceTypeLabel(catalog, "inputs.nope == 'a | b'")).toBe('boolean');
  });

  it('does not mistake a name that contains and/or for an operator', () => {
    expect(lookupReferenceTypeLabel(catalog, 'inputs.order')).toBeUndefined();
    expect(lookupReferenceTypeLabel(catalog, 'inputs.android')).toBeUndefined();
  });
});

describe('normalizeReferenceForm', () => {
  it('keeps a whole reference typed: text form becomes value form', () => {
    expect(normalizeReferenceForm('{{ steps.a.output.hits }}')).toBe('${{ steps.a.output.hits }}');
    expect(normalizeReferenceForm('${{ steps.a.output.hits }}')).toBe('${{ steps.a.output.hits }}');
  });

  it('writes references inside a sentence as text, including several value forms', () => {
    expect(normalizeReferenceForm('Found ${{ steps.a.output.total }} alerts')).toBe(
      'Found {{ steps.a.output.total }} alerts'
    );
    expect(normalizeReferenceForm('${{ a }} ${{ b }}')).toBe('{{ a }} {{ b }}');
  });

  it('leaves plain text alone', () => {
    expect(normalizeReferenceForm('escalated')).toBe('escalated');
    expect(normalizeReferenceForm('')).toBe('');
  });
});

describe('isSingleValueReference', () => {
  it('is true for a known text, number, yes/no or date', () => {
    expect(isSingleValueReference('consts.name', 'string')).toBe(true);
    expect(isSingleValueReference('consts.count', 'integer')).toBe(true);
    expect(isSingleValueReference('consts.on', 'boolean')).toBe(true);
    expect(isSingleValueReference('now', 'date')).toBe(true);
  });

  it('is false for a list or record, which a field can take whole', () => {
    expect(isSingleValueReference('consts.tags', 'string[]')).toBe(false);
    expect(isSingleValueReference('consts.doc', 'object')).toBe(false);
  });

  it('is false for anything the catalog does not know, or a filter has reshaped', () => {
    expect(isSingleValueReference('inputs.x')).toBe(false);
    expect(isSingleValueReference('inputs.x', 'unknown')).toBe(false);
    expect(isSingleValueReference('consts.name | split: ","', 'string')).toBe(false);
  });
});

describe('isContainerReference', () => {
  it('is true for a known list or record, unless a filter already reshapes it', () => {
    expect(isContainerReference('consts.tags', 'array')).toBe(true);
    expect(isContainerReference('consts.doc', 'object')).toBe(true);
    expect(isContainerReference('consts.tags | json', 'array')).toBe(false);
  });

  it('is false for text, numbers and anything the catalog does not know', () => {
    expect(isContainerReference('consts.name', 'string')).toBe(false);
    expect(isContainerReference('consts.count', 'number')).toBe(false);
    expect(isContainerReference('inputs.x')).toBe(false);
  });
});

describe('isInsideJsonString', () => {
  it('is false outside any string, before and between tokens', () => {
    expect(isInsideJsonString('', 0)).toBe(false);
    expect(isInsideJsonString('{"a": ', 6)).toBe(false);
    expect(isInsideJsonString('{"a": "x", ', 11)).toBe(false);
  });

  it('is true between the quotes of a key or a value', () => {
    expect(isInsideJsonString('{"a', 3)).toBe(true);
    expect(isInsideJsonString('{"a": "x ', 9)).toBe(true);
  });

  it('does not end a string at an escaped quote or an escaped backslash pair', () => {
    expect(isInsideJsonString('"x\\" y', 7)).toBe(true);
    expect(isInsideJsonString('"x\\\\" y', 8)).toBe(false);
  });

  it('only reads the text before the offset', () => {
    expect(isInsideJsonString('"abc"', 3)).toBe(true);
    expect(isInsideJsonString('"abc"', 5)).toBe(false);
  });
});

describe('referenceInsertion in a JSON field', () => {
  const picked = '{{ steps.a.output.ok }}';

  it('writes a JSON string holding the value form where a value goes', () => {
    expect(referenceInsertion(picked, '', 0, 0, false, true)).toEqual({
      token: '"${{ steps.a.output.ok }}"',
      from: 0,
      to: 0,
    });
    expect(referenceInsertion(picked, '{"a": ', 6, 6, false, true)).toEqual({
      token: '"${{ steps.a.output.ok }}"',
      from: 6,
      to: 6,
    });
  });

  it('escapes the quotes of the expression', () => {
    expect(referenceInsertion('{{ steps.a.output["@timestamp"] }}', '', 0, 0, false, true)).toEqual(
      {
        token: '"${{ steps.a.output[\\"@timestamp\\"] }}"',
        from: 0,
        to: 0,
      }
    );
  });

  it('keeps the text form inside a string, which already is the value', () => {
    expect(referenceInsertion(picked, '{"a": "x ', 9, 9, false, true)).toEqual({
      token: picked,
      from: 9,
      to: 9,
    });
  });

  it('changes nothing for a field that is not JSON', () => {
    expect(referenceInsertion(picked, '', 0, 0, false, false)).toEqual({
      token: picked,
      from: 0,
      to: 0,
    });
  });
});
