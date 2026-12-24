/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FlagsReader } from '@kbn/dev-cli-runner';
import { ScoutTestTarget } from '@kbn/scout-info';
import * as testFilesUtils from '../../common/utils';
import * as configValidator from './config_validator';
import { parseTestFlags } from './flags';

const validatePlaywrightConfigMock = jest.spyOn(configValidator, 'validatePlaywrightConfig');

// Mock the entire module to avoid spy redefinition issues
jest.mock('../../common/utils', () => ({
  ...jest.requireActual('../../common/utils'),
  validateAndProcessTestFiles: jest.fn(),
}));

const validateAndProcessTestFilesMock =
  testFilesUtils.validateAndProcessTestFiles as jest.MockedFunction<
    typeof testFilesUtils.validateAndProcessTestFiles
  >;

describe('parseTestFlags', () => {
  const originalTargetAttributes = process.env.SCOUT_TARGET_ATTRIBUTES;

  beforeEach(() => {
    jest.clearAllMocks();
    validatePlaywrightConfigMock.mockResolvedValue();
    delete process.env.SCOUT_TARGET_ATTRIBUTES;
  });

  afterAll(() => {
    if (originalTargetAttributes === undefined) {
      delete process.env.SCOUT_TARGET_ATTRIBUTES;
    } else {
      process.env.SCOUT_TARGET_ATTRIBUTES = originalTargetAttributes;
    }
  });

  it(`should throw an error without 'config' or 'testFiles' flag`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      headed: false,
      logToFile: false,
      preserveEsData: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      `Either '--config' or '--testFiles' flag is required`
    );
  });

  it(`should throw an error when both 'config' and 'testFiles' are provided`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      config: '/path/to/config',
      testFiles: 'test.spec.ts',
      arch: 'stateful',
      domain: 'classic',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      `Cannot use both '--config' or '--testFiles' flags at the same time`
    );
  });

  it(`should throw an error with '--arch' flag as boolean`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: true,
      domain: 'classic',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow('expected --arch to be a string');
  });

  it(`should throw an error with '--domain' flag as boolean`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: true,
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow('expected --domain to be a string');
  });

  it(`should throw an error with incorrect '--location' flag`, async () => {
    const flags = new FlagsReader({
      location: 'earth',
      arch: 'stateful',
      domain: 'classic',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      /Scout test target validation discovered 1 issue\(s\):\n - location/
    );
  });

  it(`should throw an error with incorrect '--arch' flag`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'bad_arch',
      domain: 'classic',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      /Scout test target validation discovered 1 issue\(s\):\n - arch/
    );
  });

  it(`should throw an error with incorrect '--domain' flag`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'rainbow-barfing-unicorns',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      /Scout test target validation discovered 1 issue\(s\):\n - domain/
    );
  });

  it(`should parse with serverless arch for local target`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'serverless',
      domain: 'observability_complete',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });
    validatePlaywrightConfigMock.mockResolvedValueOnce();
    const result = await parseTestFlags(flags);

    expect(result).toEqual({
      configPath: '/path/to/config',
      esFrom: undefined,
      headed: false,
      repeatEach: undefined,
      installDir: undefined,
      logsDir: undefined,
      preserveEsData: false,
      serverConfigSet: 'default',
      targetAttributes: [],
      testTarget: new ScoutTestTarget('local', 'serverless', 'observability_complete'),
    });
  });

  it(`should parse with stateful arch for local target`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: true,
      esFrom: 'snapshot',
      serverConfigSet: 'default',
    });
    validatePlaywrightConfigMock.mockResolvedValueOnce();
    const result = await parseTestFlags(flags);

    expect(result).toEqual({
      configPath: '/path/to/config',
      esFrom: 'snapshot',
      headed: true,
      repeatEach: undefined,
      installDir: undefined,
      logsDir: undefined,
      preserveEsData: false,
      serverConfigSet: 'default',
      targetAttributes: [],
      testTarget: new ScoutTestTarget('local', 'stateful', 'classic'),
    });
  });

  it(`should parse with serverless arch for cloud target`, async () => {
    const flags = new FlagsReader({
      location: 'cloud',
      arch: 'serverless',
      domain: 'security_ease',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    });
    validatePlaywrightConfigMock.mockResolvedValueOnce();
    const result = await parseTestFlags(flags);

    expect(result).toEqual({
      configPath: '/path/to/config',
      esFrom: undefined,
      headed: false,
      repeatEach: undefined,
      installDir: undefined,
      logsDir: undefined,
      preserveEsData: false,
      serverConfigSet: 'default',
      targetAttributes: [],
      testTarget: new ScoutTestTarget('cloud', 'serverless', 'security_ease'),
    });
  });

  it(`should parse with stateful flag for cloud target`, async () => {
    const flags = new FlagsReader({
      location: 'cloud',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: true,
      esFrom: 'snapshot',
      serverConfigSet: 'default',
    });
    validatePlaywrightConfigMock.mockResolvedValueOnce();
    const result = await parseTestFlags(flags);

    expect(result).toEqual({
      configPath: '/path/to/config',
      esFrom: 'snapshot',
      headed: true,
      repeatEach: undefined,
      installDir: undefined,
      logsDir: undefined,
      preserveEsData: false,
      serverConfigSet: 'default',
      targetAttributes: [],
      testTarget: new ScoutTestTarget('cloud', 'stateful', 'classic'),
    });
  });

  it(`should parse with --repeatEach flag`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      repeatEach: '5',
      serverConfigSet: 'default',
    });
    validatePlaywrightConfigMock.mockResolvedValueOnce();
    const result = await parseTestFlags(flags);

    expect(result).toEqual({
      configPath: '/path/to/config',
      esFrom: undefined,
      headed: false,
      repeatEach: 5,
      installDir: undefined,
      logsDir: undefined,
      preserveEsData: false,
      serverConfigSet: 'default',
      targetAttributes: [],
      testTarget: new ScoutTestTarget('local', 'stateful', 'classic'),
    });
  });

  it(`should throw an error when '--repeatEach' is not a number`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      repeatEach: 'abc',
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      `unable to parse --repeatEach value [abc] as a number`
    );
  });

  it(`should throw an error when '--repeatEach' is zero`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      repeatEach: '0',
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      `'--repeatEach' must be a positive integer, got '0'`
    );
  });

  it(`should throw an error when '--repeatEach' is a decimal`, async () => {
    const flags = new FlagsReader({
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      repeatEach: '2.5',
      serverConfigSet: 'default',
    });

    await expect(parseTestFlags(flags)).rejects.toThrow(
      `'--repeatEach' must be a positive integer, got '2.5'`
    );
  });

  describe('testFiles flag', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      validatePlaywrightConfigMock.mockResolvedValue();
    });

    it('should use validateAndProcessTestFiles helper and derive config path', async () => {
      const testFile =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/tests/test.spec.ts';
      const derivedConfig =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/playwright.config.ts';

      validateAndProcessTestFilesMock.mockReturnValue({
        testFiles: [testFile],
        configPath: derivedConfig,
      });

      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        testFiles: testFile,
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      const result = await parseTestFlags(flags);

      expect(validateAndProcessTestFilesMock).toHaveBeenCalledWith(testFile);
      expect(result).toEqual({
        configPath: derivedConfig,
        esFrom: undefined,
        headed: false,
        repeatEach: undefined,
        installDir: undefined,
        logsDir: undefined,
        preserveEsData: false,
        serverConfigSet: 'default',
        testFiles: [testFile],
        targetAttributes: [],
        testTarget: new ScoutTestTarget('local', 'stateful', 'classic'),
      });
    });

    it('should handle multiple test files through helper', async () => {
      const testFiles = [
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/tests/test1.spec.ts',
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/tests/test2.spec.ts',
      ];
      const testFilesString = testFiles.join(',');
      const derivedConfig =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/playwright.config.ts';

      validateAndProcessTestFilesMock.mockReturnValue({
        testFiles,
        configPath: derivedConfig,
      });

      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        testFiles: testFilesString,
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      const result = await parseTestFlags(flags);

      expect(validateAndProcessTestFilesMock).toHaveBeenCalledWith(testFilesString);
      expect(result).toEqual({
        configPath: derivedConfig,
        esFrom: undefined,
        headed: false,
        repeatEach: undefined,
        installDir: undefined,
        logsDir: undefined,
        preserveEsData: false,
        serverConfigSet: 'default',
        testFiles,
        targetAttributes: [],
        testTarget: new ScoutTestTarget('local', 'stateful', 'classic'),
      });
    });

    it('should handle API tests with correct config derivation', async () => {
      const testFile =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/api/tests/test.spec.ts';
      const derivedConfig =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/api/playwright.config.ts';

      validateAndProcessTestFilesMock.mockReturnValue({
        testFiles: [testFile],
        configPath: derivedConfig,
      });

      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        testFiles: testFile,
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      const result = await parseTestFlags(flags);

      expect(result.configPath).toBe(derivedConfig);
      expect(result.testFiles).toEqual([testFile]);
    });

    it('should handle parallel tests with correct config derivation', async () => {
      const testFile =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/parallel_tests/test.spec.ts';
      const derivedConfig =
        'x-pack/solutions/observability/plugins/my_plugin/test/scout/ui/parallel.playwright.config.ts';

      validateAndProcessTestFilesMock.mockReturnValue({
        testFiles: [testFile],
        configPath: derivedConfig,
      });

      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        testFiles: testFile,
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      const result = await parseTestFlags(flags);

      expect(result.configPath).toBe(derivedConfig);
      expect(result.testFiles).toEqual([testFile]);
    });

    it('should propagate validation errors from helper', async () => {
      const testFile = 'invalid/path/test.spec.ts';
      const errorMessage = 'Test file must be from scout directory';

      validateAndProcessTestFilesMock.mockImplementation(() => {
        throw new Error(errorMessage);
      });

      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        testFiles: testFile,
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      await expect(parseTestFlags(flags)).rejects.toThrow(errorMessage);
    });

    it('should not include testFiles in result when empty', async () => {
      const flags = new FlagsReader({
        location: 'local',
        arch: 'stateful',
        domain: 'classic',
        config: '/path/to/config',
        logToFile: false,
        preserveEsData: false,
        headed: false,
        serverConfigSet: 'default',
      });

      const result = await parseTestFlags(flags);

      expect(result).not.toHaveProperty('testFiles');
      expect(result.configPath).toBe('/path/to/config');
    });
  });

  describe('--subset', () => {
    const baseFlags = {
      location: 'local',
      arch: 'stateful',
      domain: 'classic',
      config: '/path/to/config',
      logToFile: false,
      preserveEsData: false,
      headed: false,
      serverConfigSet: 'default',
    };

    it('omits the subset entirely when the flag is not passed', async () => {
      const result = await parseTestFlags(new FlagsReader({ ...baseFlags }));

      expect(result).not.toHaveProperty('subset');
    });

    it('parses a known subset', async () => {
      const result = await parseTestFlags(new FlagsReader({ ...baseFlags, subset: 'stagingGate' }));

      expect(result.subset).toBe('stagingGate');
    });

    // the same resolver backs '--subset' on 'discover-playwright-configs', so a caller
    // building both commands can't have one accept a value the other rejects
    it('ignores surrounding whitespace, as discovery does', async () => {
      const result = await parseTestFlags(
        new FlagsReader({ ...baseFlags, subset: ' stagingGate ' })
      );

      expect(result.subset).toBe('stagingGate');
    });

    it('treats an empty value as no subset, as discovery does', async () => {
      const result = await parseTestFlags(new FlagsReader({ ...baseFlags, subset: '  ' }));

      expect(result).not.toHaveProperty('subset');
    });

    it('rejects an unknown subset and names the valid ones', async () => {
      await expect(
        parseTestFlags(new FlagsReader({ ...baseFlags, subset: 'nonsense' }))
      ).rejects.toThrow(/valid subsets: stagingGate/);
    });
  });
});
