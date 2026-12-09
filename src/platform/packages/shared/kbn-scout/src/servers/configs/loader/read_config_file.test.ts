/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'path';
import { Config } from '../config';
import { readConfigFile } from './read_config_file';

jest.mock('path', () => ({
  resolve: jest.fn(),
}));

jest.mock('../config', () => ({
  Config: jest.fn(),
}));

const validConfigPath = '/resolved/valid_config';
const noServersConfigPath = '/resolved/no_servers_config';
const brokenConfigPath = '/resolved/broken_config';
const servers = { host: 'localhost', port: 5601 };

jest.doMock(validConfigPath, () => ({ servers }), { virtual: true });
jest.doMock(noServersConfigPath, () => ({ otherProperty: 'value' }), { virtual: true });
jest.doMock(
  brokenConfigPath,
  () => {
    throw new Error('Module not found');
  },
  { virtual: true }
);

describe('readConfigFile', () => {
  const configPath = '/mock/config/path';
  const mockPathResolve = path.resolve as jest.Mock;
  const mockConfigConstructor = Config as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it(`should load and return a valid 'Config' instance when the config file exports 'servers'`, async () => {
    mockPathResolve.mockReturnValueOnce(validConfigPath);
    mockConfigConstructor.mockImplementation((rawConfig) => ({ servers: rawConfig }));

    const result = await readConfigFile(configPath);

    expect(path.resolve).toHaveBeenCalledWith(configPath);
    expect(result).toEqual({ servers });
  });

  it(`should throw an error if the config file does not export 'servers'`, async () => {
    mockPathResolve.mockReturnValueOnce(noServersConfigPath);

    await expect(readConfigFile(configPath)).rejects.toThrow(
      `No 'servers' found in the config file at path: ${noServersConfigPath}`
    );
    expect(path.resolve).toHaveBeenCalledWith(configPath);
  });

  it('should throw an error if the config file cannot be loaded', async () => {
    mockPathResolve.mockReturnValueOnce(brokenConfigPath);

    await expect(readConfigFile(configPath)).rejects.toThrow(
      `Failed to load config from ${configPath}: Module not found`
    );
    expect(path.resolve).toHaveBeenCalledWith(configPath);
  });
});
