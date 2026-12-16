/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative, resolve } from 'path';
import { getConfigFromFiles } from './read_config';

const fixtureFile = (name: string) => resolve(__dirname, '..', '__fixtures__', name);

test('reads single yaml from file system and parses to json', () => {
  const config = getConfigFromFiles([fixtureFile('config.yml')]);

  expect(config).toMatchSnapshot();
});

test('returns a deep object', () => {
  const config = getConfigFromFiles([fixtureFile('config_flat.yml')]);

  expect(config).toMatchSnapshot();
});

test('reads and merges multiple yaml files from file system and parses to json', () => {
  const config = getConfigFromFiles([fixtureFile('one.yml'), fixtureFile('two.yml')]);

  expect(config).toMatchSnapshot();
});

test('reads yaml files from file system and parses to json, even if one is missing', () => {
  const config = getConfigFromFiles([fixtureFile('one.yml'), fixtureFile('boo.yml')]);

  expect(config).toMatchSnapshot();
});

test('should inject an environment variable value when setting a value with ${ENV_VAR}', () => {
  process.env.KBN_ENV_VAR1 = 'val1';
  process.env.KBN_ENV_VAR2 = 'val2';

  const config = getConfigFromFiles([fixtureFile('en_var_ref_config.yml')]);

  delete process.env.KBN_ENV_VAR1;
  delete process.env.KBN_ENV_VAR2;

  expect(config).toMatchSnapshot();
});

test('should throw an exception when referenced environment variable in a config value does not exist', () => {
  expect(() =>
    getConfigFromFiles([fixtureFile('en_var_ref_config.yml')])
  ).toThrowErrorMatchingSnapshot();
});

describe('different cwd()', () => {
  const originalCwd = process.cwd();
  const tempCwd = resolve(__dirname);

  beforeAll(() => process.chdir(tempCwd));
  afterAll(() => process.chdir(originalCwd));

  test('resolves relative files based on the cwd', () => {
    const relativePath = relative(tempCwd, fixtureFile('one.yml'));
    const config = getConfigFromFiles([relativePath]);

    expect(config).toMatchSnapshot();
  });

  test('ignores errors loading relative paths', () => {
    const relativePath = relative(resolve(__dirname, '..', '..'), fixtureFile('one.yml'));
    const config = getConfigFromFiles([relativePath]);
    expect(config).toStrictEqual({});
  });
});

describe('serverless environment variable expansion', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'kbn-apm-read-config-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
    delete process.env.KBN_SERVERLESS_TEST_VAR;
  });

  const writeTempYaml = (name: string, content: string) => {
    const filePath = join(tempDir, name);
    writeFileSync(filePath, content, 'utf8');
    return filePath;
  };

  test('does not expand unset or set environment variables when serverless is enabled in yaml', () => {
    process.env.KBN_SERVERLESS_TEST_VAR = 'env-value';
    const file = writeTempYaml(
      'kibana.yml',
      [
        'serverless: es',
        'custom.label: "literal-${KBN_UNSET_VAR}"',
        'nested.labels:',
        '  name: "pre-${KBN_SERVERLESS_TEST_VAR}-post"',
      ].join('\n')
    );

    const config = getConfigFromFiles([file]);

    expect(config).toEqual({
      serverless: 'es',
      custom: {
        label: 'literal-${KBN_UNSET_VAR}',
      },
      nested: {
        labels: {
          name: 'pre-${KBN_SERVERLESS_TEST_VAR}-post',
        },
      },
    });
  });

  test('does not expand environment variables when expandEnvVars is false', () => {
    process.env.KBN_SERVERLESS_TEST_VAR = 'env-value';
    const file = writeTempYaml(
      'kibana.yml',
      [
        'custom.label: "literal-${KBN_UNSET_VAR}"',
        'nested.labels:',
        '  name: "${KBN_SERVERLESS_TEST_VAR}"',
      ].join('\n')
    );

    const config = getConfigFromFiles([file], { expandEnvVars: false });

    expect(config).toEqual({
      custom: {
        label: 'literal-${KBN_UNSET_VAR}',
      },
      nested: {
        labels: {
          name: '${KBN_SERVERLESS_TEST_VAR}',
        },
      },
    });
  });

  test('still expands environment variables when a later file sets serverless to false', () => {
    process.env.KBN_SERVERLESS_TEST_VAR = 'expanded-val';
    const baseFile = writeTempYaml(
      'base.yml',
      'serverless: es\nvalue: "${KBN_SERVERLESS_TEST_VAR}"\n'
    );
    const overrideFile = writeTempYaml('override.yml', 'serverless: false\n');

    const config = getConfigFromFiles([baseFile, overrideFile]);

    expect(config).toEqual({
      serverless: false,
      value: 'expanded-val',
    });
  });
});
