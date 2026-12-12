/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { ToolingLog } from '@kbn/tooling-log';

import { generateNoticeFromSource } from './generate_notice_from_source';

const makeNoticeComment = (body: string) => `/* ${'@' + 'notice'}\n * ${body}\n */\n`;

describe('generateNoticeFromSource', () => {
  let directory: string;
  const log = new ToolingLog();

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'kbn-notice-source-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('collects notice comments from source files and skips shared_built_assets at any depth', async () => {
    const sourceDir = join(directory, 'src/platform/packages/private/kbn-ui-shared-deps-src/src');
    const nestedAssetsDir = join(
      directory,
      'src/platform/packages/private/kbn-ui-shared-deps-src/shared_built_assets'
    );
    const rootAssetsDir = join(directory, 'shared_built_assets');

    await Promise.all([
      mkdir(sourceDir, { recursive: true }),
      mkdir(nestedAssetsDir, { recursive: true }),
      mkdir(rootAssetsDir, { recursive: true }),
    ]);

    await Promise.all([
      writeFile(join(sourceDir, 'polyfills.js'), makeNoticeComment('Real source notice')),
      writeFile(
        join(nestedAssetsDir, 'kbn-ui-shared-deps-src.js'),
        makeNoticeComment('Nested generated bundle notice')
      ),
      writeFile(
        join(rootAssetsDir, 'bundle.js'),
        makeNoticeComment('Root generated bundle notice')
      ),
    ]);

    const notice = await generateNoticeFromSource({
      productName: 'Kibana',
      directory,
      log,
    });

    expect(notice).toContain('Real source notice');
    expect(notice).not.toContain('Nested generated bundle notice');
    expect(notice).not.toContain('Root generated bundle notice');
  });
});
