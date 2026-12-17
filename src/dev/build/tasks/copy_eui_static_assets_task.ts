/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fsp from 'fs/promises';
import { globbySync } from 'globby';

import type { Task } from '../lib';
import { copyAll } from '../lib';

const EUI_LOADING_RING_DIR = 'node_modules/@elastic/eui/dist/loading_elastic_ring';
const CORE_APPS_ASSETS_EUI_DIR = 'src/core/packages/apps/server-internal/assets/eui';

/**
 * Copies EUI's static assets into the assets of core apps. Today these are the styles and the
 * script of the loading ring, which the boot splash loads. The distributable has no `@elastic/eui`
 * (the server does not import it, see `scripts/check_server_import_graph`), so the files are
 * copied from the repo. The assets are served at `/ui/{path*}` and copied to the CDN assets (see
 * `create_cdn_assets_task.ts`).
 *
 * In development core serves the files from `node_modules` (see `core_app.ts`).
 */
export const CopyEuiStaticAssets: Task = {
  description: "Copying EUI's static assets into the core assets",

  async run(config, log, build) {
    const source = config.resolveFromRepo(EUI_LOADING_RING_DIR);

    // `copyAll` copies nothing for a missing folder, and the splash would have no ring
    try {
      await Fsp.access(source);
    } catch (error) {
      throw new Error(
        `${EUI_LOADING_RING_DIR} not found: the installed @elastic/eui has no static files for the loading ring`
      );
    }
    if (globbySync(['*.css', '*.js'], { cwd: source }).length !== 2) {
      throw new Error(`${EUI_LOADING_RING_DIR} must have loading_elastic_ring.css and .js`);
    }

    await copyAll(source, build.resolvePath(CORE_APPS_ASSETS_EUI_DIR));
  },
};
