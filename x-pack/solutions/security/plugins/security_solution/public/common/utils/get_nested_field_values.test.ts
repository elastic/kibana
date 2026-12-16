/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getNestedFieldValues } from './get_nested_field_values';

describe('getNestedFieldValues', () => {
  it('returns the values of a flat field', () => {
    expect(getNestedFieldValues({ 'host.name': ['host-1', 'host-2'] }, 'host.name')).toEqual([
      'host-1',
      'host-2',
    ]);
  });

  it('wraps a flat value that is not an array', () => {
    expect(getNestedFieldValues({ _id: 'alert-1' }, '_id')).toEqual(['alert-1']);
  });

  it('returns the values of a nested field leaf across every nested document, in order', () => {
    const fields = {
      'threat.enrichments': [
        { 'matched.atomic': ['a'], 'matched.field': ['source.ip'] },
        { 'matched.atomic': ['b'], 'matched.field': ['source.ip'] },
        { 'matched.atomic': ['c', 'd'], 'matched.field': ['destination.ip'] },
      ],
    };

    expect(getNestedFieldValues(fields, 'threat.enrichments.matched.atomic')).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('returns a value repeated across nested documents once, keeping first-seen order', () => {
    const fields = {
      'threat.enrichments': [
        { 'matched.atomic': ['evil0.com'], 'indicator.provider': ['abuse.ch'] },
        { 'matched.atomic': ['evil1.com'], 'indicator.provider': ['otx'] },
        { 'matched.atomic': ['evil0.com'], 'indicator.provider': ['otx'] },
      ],
    };

    expect(getNestedFieldValues(fields, 'threat.enrichments.matched.atomic')).toEqual([
      'evil0.com',
      'evil1.com',
    ]);
  });

  it('keeps repeated values of a flat field as Elasticsearch returned them', () => {
    expect(getNestedFieldValues({ tags: ['a', 'a'] }, 'tags')).toEqual(['a', 'a']);
  });

  it('returns the values of a nested field inside another nested field', () => {
    const fields = {
      'threat.enrichments': [
        { 'indicator.related': [{ 'file.name': ['one.exe'] }, { 'file.name': ['two.exe'] }] },
        { 'indicator.related': [{ 'file.name': ['three.exe'] }] },
      ],
    };

    expect(getNestedFieldValues(fields, 'threat.enrichments.indicator.related.file.name')).toEqual([
      'one.exe',
      'two.exe',
      'three.exe',
    ]);
  });

  it('prefers a flat field over a nested match with the same name', () => {
    const fields = {
      'threat.enrichments.matched.atomic': ['flat'],
      'threat.enrichments': [{ 'matched.atomic': ['nested'] }],
    };

    expect(getNestedFieldValues(fields, 'threat.enrichments.matched.atomic')).toEqual(['flat']);
  });

  it('returns undefined when no nested document has the leaf', () => {
    const fields = { 'threat.enrichments': [{ 'matched.field': ['source.ip'] }] };

    expect(getNestedFieldValues(fields, 'threat.enrichments.matched.atomic')).toBeUndefined();
  });

  it('returns undefined when the parent is an array of strings', () => {
    const fields = { 'threat.enrichments': ['a', 'b'] };

    expect(getNestedFieldValues(fields, 'threat.enrichments.matched.atomic')).toBeUndefined();
  });

  it('returns undefined when the field is missing', () => {
    expect(getNestedFieldValues({ 'host.name': ['host-1'] }, 'user.name')).toBeUndefined();
  });
});
