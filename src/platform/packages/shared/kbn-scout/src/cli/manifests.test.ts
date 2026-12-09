/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { unlinkSync } from 'node:fs';
import { isFailError } from '@kbn/dev-cli-errors';
import { findPackageForPath } from '@kbn/repo-packages';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ensureScoutConfigManifests,
  generateProjectScoutConfigManifests,
  generateScoutConfigManifest,
  resolveScoutManifestMoonTargets,
} from './manifests';
import { playwrightCLI } from '../playwright/cli_wrapper';
import { readScoutTestingScope } from '../tests_discovery/testing_scope';

jest.mock('node:child_process', () => ({
  spawn: jest.fn(),
}));

jest.mock('node:fs', () => ({
  ...jest.requireActual('node:fs'),
  unlinkSync: jest.fn(),
}));

jest.mock('@kbn/moon', () => ({
  getMoonExecutablePath: jest.fn().mockResolvedValue('/repo/node_modules/.bin/moon'),
}));

jest.mock('@kbn/repo-packages', () => ({
  findPackageForPath: jest.fn(),
}));

jest.mock('../playwright/cli_wrapper', () => ({
  playwrightCLI: { test: jest.fn() },
}));

jest.mock('../tests_discovery/testing_scope', () => ({
  readScoutTestingScope: jest.fn(),
}));

jest.mock('@kbn/scout-reporting', () => ({
  testConfigs: {
    all: [],
    log: null,
    findPaths: jest.fn().mockReturnValue([]),
    reload: jest.fn(),
  },
  testConfig: {
    fromPath: jest.fn((configPath: string) => ({
      path: configPath,
      manifest: {
        path: configPath
          .replace(/\/ui\/.*$/, '/.meta/ui/standard.json')
          .replace(/\/api\/.*$/, '/.meta/api/standard.json'),
        exists: false,
        testChannels: [],
        tests: [],
      },
    })),
  },
  testConfigManifests: { findPaths: jest.fn().mockReturnValue([]) },
  testableModules: { allIncludingConfigs: [] },
}));

const createMockLog = (): jest.Mocked<ToolingLog> =>
  ({
    debug: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
    write: jest.fn(),
  }) as unknown as jest.Mocked<ToolingLog>;

const createSpawnProcess = (exitCode: number) => {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setImmediate(() => child.emit('close', exitCode));
  return child;
};

describe('generateScoutConfigManifest', () => {
  const playwrightTestMock = playwrightCLI.test as jest.Mock;
  const configPath = 'x-pack/platform/plugins/shared/maps/test/scout/api/playwright.config.ts';

  beforeEach(() => {
    playwrightTestMock.mockReset();
  });

  it(`returns the Playwright result when '--list' exits with code 0`, async () => {
    playwrightTestMock.mockResolvedValueOnce({ exitCode: 0 });

    await expect(generateScoutConfigManifest(configPath)).resolves.toEqual({ exitCode: 0 });

    expect(playwrightTestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        config: configPath,
        list: true,
        passWithNoTests: true,
        project: 'local',
      }),
      {},
      undefined
    );
  });

  it(`throws a FailError when '--list' exits non-zero`, async () => {
    playwrightTestMock.mockResolvedValueOnce({ exitCode: 1 });

    const error = await generateScoutConfigManifest(configPath).catch((err) => err);

    expect(isFailError(error)).toBe(true);
    expect(error.message).toMatch(
      /Failed to discover tests for Scout config at '.*playwright\.config\.ts': playwright --list exited with code 1/
    );
  });
});

describe('generateProjectScoutConfigManifests', () => {
  const playwrightTestMock = playwrightCLI.test as jest.Mock;
  const mockScoutReporting = jest.requireMock('@kbn/scout-reporting');
  const unlinkMock = unlinkSync as jest.Mock;

  const configPath = 'x-pack/platform/plugins/shared/maps/test/scout/api/playwright.config.ts';

  beforeEach(() => {
    playwrightTestMock.mockReset();
    unlinkMock.mockReset();
    mockScoutReporting.testConfigManifests.findPaths.mockReset().mockReturnValue([]);
  });

  it('retries failed configs sequentially and logs error messages', async () => {
    const log = createMockLog();
    playwrightTestMock
      .mockResolvedValueOnce({ exitCode: 1 })
      .mockResolvedValueOnce({ exitCode: 0 });

    const updated = await generateProjectScoutConfigManifests(
      [configPath],
      'x-pack/platform/plugins/shared/maps',
      log
    );

    expect(updated).toEqual([configPath]);
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining(
        `Failed to generate manifest for test config at '${configPath}': Failed to discover tests`
      )
    );
    expect(playwrightTestMock).toHaveBeenCalledTimes(2);
  });

  it('logs string representations for non-Error rejections and retries', async () => {
    const log = createMockLog();
    playwrightTestMock
      .mockRejectedValueOnce('unexpected string rejection')
      .mockResolvedValueOnce({ exitCode: 0 });

    await generateProjectScoutConfigManifests([configPath], undefined, log);

    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining(
        `Failed to generate manifest for test config at '${configPath}': unexpected string rejection`
      )
    );
  });

  it('prunes dangling manifests inside the project source root and skips non-Scout paths', async () => {
    const log = createMockLog();
    const staleManifest = 'x-pack/platform/plugins/shared/maps/test/scout/.meta/ui/standard.json';
    const expectedManifest =
      'x-pack/platform/plugins/shared/maps/test/scout/.meta/api/standard.json';
    mockScoutReporting.testConfigManifests.findPaths.mockReturnValue([
      staleManifest,
      expectedManifest,
    ]);
    playwrightTestMock.mockResolvedValue({ exitCode: 0 });

    const updated = await generateProjectScoutConfigManifests(
      [configPath, 'packages/kbn-perf-page-load/test/scout_lighthouse/ui/playwright.config.ts'],
      'x-pack/platform/plugins/shared/maps',
      log
    );

    expect(updated).toEqual([configPath]);
    expect(unlinkMock).toHaveBeenCalledTimes(1);
    expect(unlinkMock.mock.calls[0][0]).toContain(staleManifest);
  });
});

describe('resolveScoutManifestMoonTargets', () => {
  const findPackageMock = findPackageForPath as jest.Mock;
  const readScopeMock = readScoutTestingScope as jest.Mock;

  const knownConfigPaths = [
    'src/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts',
    'x-pack/platform/plugins/shared/maps/test/scout/api/playwright.config.ts',
  ];

  beforeEach(() => {
    findPackageMock.mockReset();
    readScopeMock.mockReset();
    findPackageMock.mockImplementation((_root: string, filePath: string) => {
      if (filePath.includes('/discover/')) return { id: '@kbn/discover-plugin' };
      if (filePath.includes('/maps/')) return { id: '@kbn/maps-plugin' };
      return undefined;
    });
  });

  it('returns full workspace target when neither configs nor scope is provided', () => {
    expect(resolveScoutManifestMoonTargets({ knownConfigPaths })).toEqual([':scoutManifests']);
  });

  it('resolves owning project targets for explicit config paths', () => {
    expect(
      resolveScoutManifestMoonTargets({
        configPaths: ['./x-pack/platform/plugins/shared/maps/test/scout/api/playwright.config.ts'],
        knownConfigPaths,
      })
    ).toEqual(['@kbn/maps-plugin:scoutManifests']);
  });

  it('scopes to affected config owners for tests-only scope', () => {
    readScopeMock.mockReturnValue({
      kind: 'tests-only',
      affectedModules: ['@kbn/discover-plugin', '@kbn/maps-plugin'],
      affectedConfigs: ['src/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts'],
    });

    expect(
      resolveScoutManifestMoonTargets({
        testingScopePath: '.scout/testing_scope.json',
        knownConfigPaths,
      })
    ).toEqual(['@kbn/discover-plugin:scoutManifests']);
  });

  it('intersects affectedModules with Scout-bearing projects for dependency-tree scope', () => {
    readScopeMock.mockReturnValue({
      kind: 'dependency-tree',
      affectedModules: ['@kbn/non-scout-pkg', '@kbn/maps-plugin'],
    });

    expect(
      resolveScoutManifestMoonTargets({
        testingScopePath: '.scout/testing_scope.json',
        knownConfigPaths,
      })
    ).toEqual(['@kbn/maps-plugin:scoutManifests']);
  });

  it('returns empty targets when dependency-tree scope selects zero Scout projects', () => {
    readScopeMock.mockReturnValue({
      kind: 'dependency-tree',
      affectedModules: ['@kbn/non-scout-pkg'],
    });

    expect(
      resolveScoutManifestMoonTargets({
        testingScopePath: '.scout/testing_scope.json',
        knownConfigPaths,
      })
    ).toEqual([]);
  });
});

describe('ensureScoutConfigManifests', () => {
  const spawnMock = spawn as jest.Mock;
  const findPackageMock = findPackageForPath as jest.Mock;
  const mockScoutReporting = jest.requireMock('@kbn/scout-reporting');

  beforeEach(() => {
    spawnMock.mockReset();
    findPackageMock.mockReset();
    mockScoutReporting.testConfigs.findPaths.mockReturnValue([
      'src/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts',
    ]);
    mockScoutReporting.testConfigs.reload.mockReset();
    mockScoutReporting.testConfigManifests.findPaths.mockReturnValue([]);
    findPackageMock.mockReturnValue({ id: '@kbn/discover-plugin' });
  });

  it('runs Moon with --force and MOON_CACHE=off when force is true and reloads configs', async () => {
    spawnMock.mockImplementation(() => createSpawnProcess(0));
    const log = createMockLog();

    const targets = await ensureScoutConfigManifests({
      force: true,
      concurrencyLimit: 3,
      log,
    });

    expect(targets).toEqual([':scoutManifests']);
    expect(spawnMock).toHaveBeenCalledWith(
      '/repo/node_modules/.bin/moon',
      ['run', '--force', '--concurrency', '3', ':scoutManifests'],
      expect.objectContaining({
        env: expect.objectContaining({
          CI_STATS_DISABLED: 'true',
          MOON_CACHE: 'off',
        }),
      })
    );
    expect(mockScoutReporting.testConfigs.reload).toHaveBeenCalledTimes(1);
  });

  it('throws FailError when Moon exits non-zero', async () => {
    spawnMock.mockImplementation(() => createSpawnProcess(2));

    const error = await ensureScoutConfigManifests({ log: createMockLog() }).catch((err) => err);
    expect(isFailError(error)).toBe(true);
    expect(error.message).toContain('Moon Scout manifest generation exited with code 2');
  });
});
