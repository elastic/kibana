/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

const PUBLIC_DIR = join(__dirname, '..');

const ROUTES_FILE = 'routes/config.tsx';
const ALLOWED_DIRECTORIES: readonly string[] = ['__fixtures__'];
const TEST_ONLY_FILE = /(\.test\.tsx?$)|(^mocks\.tsx$)/;
const TYPE_NAME_LITERAL = /(['"`])(host|k8s\.deployment)\1/;
// A relative import of a `__fixtures__/` module or of the plugin's `mocks` module.
const TEST_ONLY_IMPORT = /from '(?:\.\.?\/)+(?:[^']*\/)?(?:__fixtures__\/[^']*|mocks)'/;

const listProductionFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return ALLOWED_DIRECTORIES.includes(entry.name) ? [] : listProductionFiles(path);
    }
    const isSource = /\.tsx?$/.test(entry.name);
    return isSource && !TEST_ONLY_FILE.test(entry.name) ? [relative(PUBLIC_DIR, path)] : [];
  });

describe('entity type names in the app', () => {
  it('are not named by production code', () => {
    const filesNamingAType = listProductionFiles(PUBLIC_DIR).filter((file) =>
      TYPE_NAME_LITERAL.test(readFileSync(join(PUBLIC_DIR, file), 'utf8'))
    );

    expect(filesNamingAType).toEqual([]);
  });

  it('recognizes a type name and reads the sources, so the scan can fail', () => {
    expect(TYPE_NAME_LITERAL.test(`const type = 'host';`)).toBe(true);
    expect(TYPE_NAME_LITERAL.test(`const type = "k8s.deployment";`)).toBe(true);
    expect(TYPE_NAME_LITERAL.test(`const category = 'hosts';`)).toBe(false);
    expect(listProductionFiles(PUBLIC_DIR)).toContain(ROUTES_FILE);
  });
});

const listNonTestFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__fixtures__' ? [] : listNonTestFiles(path);
    }
    const isSource = /\.tsx?$/.test(entry.name);
    return isSource && !TEST_ONLY_FILE.test(entry.name) ? [relative(PUBLIC_DIR, path)] : [];
  });

describe('test-only modules in the app', () => {
  it('are not imported by production code', () => {
    const filesImportingTestOnlyCode = listNonTestFiles(PUBLIC_DIR).filter((file) =>
      TEST_ONLY_IMPORT.test(readFileSync(join(PUBLIC_DIR, file), 'utf8'))
    );

    expect(filesImportingTestOnlyCode).toEqual([]);
  });

  it('recognizes an import of a fixture or of the mocks, so the scan can fail', () => {
    expect(TEST_ONLY_IMPORT.test(`from '../../../__fixtures__/inventory_client';`)).toBe(true);
    expect(TEST_ONLY_IMPORT.test(`from '../../mocks';`)).toBe(true);
    expect(TEST_ONLY_IMPORT.test(`from './mocks';`)).toBe(true);
    expect(TEST_ONLY_IMPORT.test(`from '@kbn/core/public/mocks';`)).toBe(false);
    expect(listNonTestFiles(PUBLIC_DIR)).toContain(ROUTES_FILE);
  });
});
