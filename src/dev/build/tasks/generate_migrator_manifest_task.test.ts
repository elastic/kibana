/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Os from 'os';
import Path from 'path';

import { ToolingLog } from '@kbn/tooling-log';

import {
  GenerateMigratorManifest,
  MIGRATOR_MANIFEST_PATH_SEGMENTS,
} from './generate_migrator_manifest_task';
import { Build, DOWNLOAD_PLATFORMS, SERVERLESS_PLATFORMS, exec } from '../lib';
import { getMockConfig } from '../lib/__mocks__/get_config';

jest.mock('../lib', () => {
  const actual = jest.requireActual('../lib');
  return {
    ...actual,
    exec: jest.fn(),
  };
});

const mockedExec = exec as jest.MockedFunction<typeof exec>;

describe('GenerateMigratorManifest', () => {
  const log = new ToolingLog();
  const config = getMockConfig();
  const build = new Build(config);
  let tmpDir: string;

  const manifestPathFor = (platformName: string) =>
    Path.resolve(tmpDir, platformName, ...MIGRATOR_MANIFEST_PATH_SEGMENTS);

  beforeEach(() => {
    jest.clearAllMocks();
    tmpDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'generate-migrator-manifest-task-test-'));
    jest.spyOn(config, 'getTargetPlatforms').mockReturnValue([...SERVERLESS_PLATFORMS]);
    jest
      .spyOn(config, 'resolveFromRepo')
      .mockImplementation((...segments: string[]) => Path.resolve(tmpDir, 'repo', ...segments));
    jest
      .spyOn(build, 'resolvePath')
      .mockImplementation((...segments: string[]) => Path.resolve(tmpDir, 'build', ...segments));
    jest
      .spyOn(build, 'resolvePathForPlatform')
      .mockImplementation((platform, ...segments: string[]) =>
        Path.resolve(tmpDir, platform.toString(), ...segments)
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('skips when no serverless platform is targeted', async () => {
    jest.spyOn(config, 'getTargetPlatforms').mockReturnValue([...DOWNLOAD_PLATFORMS]);

    await GenerateMigratorManifest.run(config, log, build);

    expect(mockedExec).not.toHaveBeenCalled();
  });

  it('generates the manifest once on host Node and copies it into every serverless platform without creating data/uuid', async () => {
    const manifestJson = JSON.stringify({
      schemaVersion: 1,
      kibanaVersion: '8.0.0',
      commitSha: config.getBuildSha(),
    });

    mockedExec.mockImplementation(async (_log, _cmd, args) => {
      const outputIdx = args.indexOf('--output');
      const outputPath = args[outputIdx + 1];
      Fs.mkdirSync(Path.dirname(outputPath), { recursive: true });
      Fs.writeFileSync(outputPath, manifestJson, 'utf8');
    });

    await GenerateMigratorManifest.run(config, log, build);

    const [firstPlatform] = SERVERLESS_PLATFORMS;
    expect(mockedExec).toHaveBeenCalledTimes(1);
    expect(mockedExec).toHaveBeenCalledWith(
      log,
      process.execPath,
      [
        Path.resolve(tmpDir, 'repo', 'scripts/generate_migrator_manifest.js'),
        '--output',
        manifestPathFor(firstPlatform.toString()),
        '--commit-sha',
        config.getBuildSha(),
      ],
      { cwd: Path.resolve(tmpDir, 'repo') }
    );

    for (const platform of SERVERLESS_PLATFORMS) {
      const targetPath = manifestPathFor(platform.toString());
      expect(Fs.existsSync(targetPath)).toBe(true);
      expect(Fs.readFileSync(targetPath, 'utf8')).toBe(manifestJson);
    }

    expect(Fs.existsSync(build.resolvePath('data', 'uuid'))).toBe(false);
  });

  it('propagates generator failures', async () => {
    mockedExec.mockRejectedValue(new Error('manifest generation failed'));

    await expect(GenerateMigratorManifest.run(config, log, build)).rejects.toThrow(
      'manifest generation failed'
    );
  });
});
