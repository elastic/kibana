/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

import {
  DEV_ONLY_BUNDLE_MARKERS,
  findDevOnlyMarkersInBundles,
  findDevOnlyPackagesInBuild,
} from './assert_no_dev_only_plugins';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kibana-assert-dev-only-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('findDevOnlyMarkersInBundles', () => {
  it('reports every bundle file that contains a dev-only marker', async () => {
    await mkdir(join(root, 'chunks'), { recursive: true });
    await writeFile(join(root, 'kibana.bundle.js'), 'var a = 1;');
    await writeFile(
      join(root, 'chunks', 'plugin-discover.abc.js'),
      `register("${DEV_ONLY_BUNDLE_MARKERS[0]}")`
    );
    await writeFile(join(root, 'chunks', 'plugin-discover.abc.js.br'), DEV_ONLY_BUNDLE_MARKERS[1]);

    await expect(findDevOnlyMarkersInBundles(root)).resolves.toEqual([
      { file: 'chunks/plugin-discover.abc.js', marker: DEV_ONLY_BUNDLE_MARKERS[0] },
    ]);
  });

  it('reports nothing for clean bundles', async () => {
    await writeFile(join(root, 'kibana.bundle.js'), 'var discover = "state";');
    await expect(findDevOnlyMarkersInBundles(root)).resolves.toEqual([]);
  });
});

describe('findDevOnlyPackagesInBuild', () => {
  const resolveBuildPath = (...paths: string[]) => join(root, ...paths);

  it('reports nothing when no devOnly package is present', async () => {
    await expect(findDevOnlyPackagesInBuild(process.cwd(), resolveBuildPath)).resolves.toEqual([]);
  });

  it('reports a devOnly package installed into the build', async () => {
    await mkdir(join(root, 'node_modules', '@kbn', 'webmcp-plugin'), { recursive: true });
    await expect(findDevOnlyPackagesInBuild(process.cwd(), resolveBuildPath)).resolves.toEqual([
      'node_modules/@kbn/webmcp-plugin',
    ]);
  });
});
