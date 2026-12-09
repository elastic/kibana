/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ImportRecord } from './import_report';
import { createImportReport, findImportChains, getPackageName } from './import_report';

const ROOT = '/repo';
const findKibanaModuleId = (path: string) =>
  path.startsWith('/repo/src/plugins/data/') ? '@kbn/data-plugin' : undefined;
const getPackage = (path: string) => getPackageName(path, ROOT, findKibanaModuleId);

describe('getPackageName', () => {
  it.each([
    ['/repo/node_modules/@elastic/eui/lib/index.js', '@elastic/eui'],
    ['/repo/node_modules/react/index.js', 'react'],
    ['/repo/node_modules/@scope/outer/node_modules/inner/lib/x.js', 'inner'],
    ['/repo/src/plugins/data/common/mocks.ts', '@kbn/data-plugin'],
    ['/repo/src/setup_node_env/index.js', 'src/setup_node_env'],
    ['/elsewhere/file.js', '/elsewhere/file.js'],
  ])('%s -> %s', (path, expected) => {
    expect(getPackageName(path, ROOT, findKibanaModuleId)).toBe(expected);
  });
});

const records: ImportRecord[] = [
  {
    testPath: '/repo/src/plugins/data/a.test.ts',
    modules: [
      ['/repo/setup.js', null],
      ['/repo/src/plugins/data/a.test.ts', null],
      ['/repo/src/plugins/data/common/mocks.ts', '/repo/src/plugins/data/a.test.ts'],
      ['/repo/node_modules/@elastic/eui/index.js', '/repo/src/plugins/data/common/mocks.ts'],
      ['/repo/node_modules/@elastic/eui/button.js', '/repo/node_modules/@elastic/eui/index.js'],
    ],
  },
  {
    testPath: '/repo/src/plugins/data/b.test.ts',
    modules: [
      ['/repo/setup.js', null],
      ['/repo/src/plugins/data/b.test.ts', null],
      ['/repo/src/plugins/data/common/mocks.ts', '/repo/src/plugins/data/b.test.ts'],
      ['/repo/node_modules/@elastic/eui/index.js', '/repo/src/plugins/data/common/mocks.ts'],
    ],
  },
  {
    testPath: '/repo/src/plugins/data/c.test.ts',
    modules: [
      ['/repo/setup.js', null],
      ['/repo/node_modules/@elastic/eui/index.js', '/repo/setup.js'],
      ['/repo/src/plugins/data/c.test.ts', null],
    ],
  },
];

describe('createImportReport', () => {
  it('counts modules per test file and per package', () => {
    const report = createImportReport(records, ROOT, getPackage);

    expect(report.modules).toBe(12);
    expect(report.testFiles[0]).toEqual({
      testFile: 'src/plugins/data/a.test.ts',
      modules: 5,
      packages: { 'setup.js': 1, '@kbn/data-plugin': 2, '@elastic/eui': 2 },
    });
    expect(report.packages.find(({ name }) => name === '@elastic/eui')).toEqual({
      name: '@elastic/eui',
      modules: 4,
      testFiles: 3,
    });
  });
});

describe('findImportChains', () => {
  it('follows the first module of the package back to the test or setup file, grouped by chain', () => {
    expect(findImportChains(records, '@elastic/eui', ROOT, getPackage)).toEqual([
      {
        chain: ['src/plugins/data/common/mocks.ts', 'node_modules/@elastic/eui/index.js'],
        testFiles: ['src/plugins/data/a.test.ts', 'src/plugins/data/b.test.ts'],
      },
      {
        chain: ['setup.js', 'node_modules/@elastic/eui/index.js'],
        testFiles: ['src/plugins/data/c.test.ts'],
      },
    ]);
  });
});
