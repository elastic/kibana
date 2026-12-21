/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { validateName } from '../../common/validation';
import { getCopyName } from './copy_name';

const named = (...names: string[]) => names.map((name) => ({ name }));

describe('getCopyName', () => {
  it('suggests the name with "-copy"', () => {
    expect(getCopyName('catalog-fast', named('catalog-fast'))).toBe('catalog-fast-copy');
  });

  it('numbers the copy from 2, skipping names in use', () => {
    expect(
      getCopyName('catalog', named('catalog', 'catalog-copy', 'catalog-copy-2', 'catalog-copy-4'))
    ).toBe('catalog-copy-3');
  });

  it('drops the leading characters a new name cannot start with', () => {
    expect(getCopyName('_converted_indices', [])).toBe('converted_indices-copy');
  });

  it('replaces the characters a name cannot have', () => {
    expect(getCopyName('Logs.Fast', [])).toBe('logs-fast-copy');
  });

  it('cuts a long name to fit, also when numbering', () => {
    const name = 'a'.repeat(255);
    const first = getCopyName(name, []);
    expect(first).toBe(`${'a'.repeat(250)}-copy`);
    expect(getCopyName(name, named(first))).toBe(`${'a'.repeat(248)}-copy-2`);
    expect(validateName(first)).toBeUndefined();
  });

  it('gives a valid name when nothing of the name is left', () => {
    expect(getCopyName('___', [])).toBe('copy');
    expect(getCopyName('___', named('copy'))).toBe('copy-2');
    expect(validateName(getCopyName('___', []))).toBeUndefined();
  });
});
