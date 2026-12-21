/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Os from 'os';
import Path from 'path';
import Fsp from 'fs/promises';

import { ToolingLog } from '@kbn/tooling-log';

import { CopyEuiStaticAssets } from './copy_eui_static_assets_task';

describe('CopyEuiStaticAssets', () => {
  const log = new ToolingLog();
  let repo: string;
  let buildDir: string;

  const run = () =>
    CopyEuiStaticAssets.run(
      { resolveFromRepo: (...parts: string[]) => Path.resolve(repo, ...parts) } as any,
      log,
      { resolvePath: (...parts: string[]) => Path.resolve(buildDir, ...parts) } as any
    );

  const writeEuiFiles = async (names: string[]) => {
    const dir = Path.join(repo, 'node_modules/@elastic/eui/dist/loading_elastic_ring');
    await Fsp.mkdir(dir, { recursive: true });
    await Promise.all(names.map((name) => Fsp.writeFile(Path.join(dir, name), name)));
  };

  beforeEach(async () => {
    repo = await Fsp.mkdtemp(Path.join(Os.tmpdir(), 'eui-ring-repo-'));
    buildDir = await Fsp.mkdtemp(Path.join(Os.tmpdir(), 'eui-ring-build-'));
  });

  afterEach(async () => {
    await Fsp.rm(repo, { recursive: true, force: true });
    await Fsp.rm(buildDir, { recursive: true, force: true });
  });

  it('copies the styles and the script into the assets of core apps', async () => {
    await writeEuiFiles(['loading_elastic_ring.css', 'loading_elastic_ring.js']);

    await run();

    const assets = Path.join(buildDir, 'src/core/packages/apps/server-internal/assets/eui');
    expect((await Fsp.readdir(assets)).sort()).toEqual([
      'loading_elastic_ring.css',
      'loading_elastic_ring.js',
    ]);
    expect(await Fsp.readFile(Path.join(assets, 'loading_elastic_ring.js'), 'utf8')).toBe(
      'loading_elastic_ring.js'
    );
  });

  it('fails if the installed EUI has no loading ring files, so the splash is not left empty', async () => {
    await expect(run()).rejects.toThrow(/not found/);
  });

  it('fails if a file is missing', async () => {
    await writeEuiFiles(['loading_elastic_ring.css']);

    await expect(run()).rejects.toThrow(/must have loading_elastic_ring.css and .js/);
  });
});
