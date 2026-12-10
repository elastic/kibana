/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFile } from 'fs/promises';
import { relative } from 'path';
import { globby } from 'globby';

import type { ToolingLog } from '@kbn/tooling-log';

const NOTICE_COMMENT_RE = /\/\*[\s\n\*]*@notice([\w\W]+?)\*\//g;
const NEWLINE_RE = /\r?\n/g;
const READ_CONCURRENCY = 64;

interface Options {
  /**
   * Name to print at the top of the notice
   */
  productName: string;
  /**
   * absolute path to the repo to search for @notice comments
   */
  directory: string;
  log: ToolingLog;
}

/**
 * Generates the text for the NOTICE.txt file at the root of the
 * repo which details the licenses for code that is copied/vendored
 * into the repository.
 */
export async function generateNoticeFromSource({ productName, directory, log }: Options) {
  const select = [
    '**/*.{js,mjs,scss,css,ts,tsx}',
    '!{node_modules,build,dist,data,built_assets,shared_built_assets}/**',
    '!packages/**/{node_modules,build,dist}/**',
    '!src/plugins/*/{node_modules,build,dist}/**',
    '!src/core/packages/**/{node_modules,build,dist}/**',
    '!src/platform/**/{node_modules,build,dist}/**',
    '!x-pack/{node_modules,build,dist,data}/**',
    '!x-pack/packages/**/{node_modules,build,dist}/**',
    '!x-pack/platform/**/{node_modules,build,dist}/**',
    '!x-pack/solutions/**/{node_modules,build,dist}/**',
    '!x-pack/plugins/**/{node_modules,build,dist}/**',
    '!**/target/**',
  ];

  log.info(`Searching ${directory} for multi-line comments starting with @notice`);

  const files = await globby(select, {
    cwd: directory,
    followSymbolicLinks: false,
    absolute: true,
  });
  const noticeComments = new Set<string>();
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < files.length) {
      const file = files[nextIndex++];
      const source = await readFile(file, 'utf-8');
      const relativeFile = relative(directory, file);
      log.verbose(`Checking for @notice comments in ${relativeFile}`);
      if (!source.includes('@notice')) continue;
      for (const match of source.matchAll(NOTICE_COMMENT_RE)) {
        log.info(`Found @notice comment in ${relativeFile}`);
        noticeComments.add(match[1]);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, worker));

  let noticeText = '';
  noticeText += `${productName}\n`;
  noticeText += `Copyright 2012-${new Date().getUTCFullYear()} Elasticsearch B.V.\n`;

  for (const comment of [...noticeComments].sort()) {
    noticeText += '\n---\n';
    noticeText += comment
      .split(NEWLINE_RE)
      .map((line) =>
        line
          // trim whitespace
          .trim()
          // trim leading * and a single space
          .replace(/(^\* ?)/, '')
      )
      .join('\n')
      .trim();
    noticeText += '\n';
  }

  noticeText += '\n';

  log.debug(`notice text:\n\n${noticeText}`);
  return noticeText;
}
