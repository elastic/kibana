/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Crypto from 'node:crypto';
import Fs from 'node:fs';
import Path from 'node:path';

import type { Plugin } from 'vite';
import { REPO_ROOT } from '@kbn/repo-info';

import { splitQuery } from './kbn_resolver_plugin';

const TEST_FILE_RE = /\.(?:test|vitest)\.(js|mjs|ts|tsx)$/;

/**
 * Vite plugin activated when `KBN_VITEST_IMPORT_REPORT_DIR` is set.
 * Runs with `enforce: 'pre'` before other resolvers so every resolved `(modulePath, importerPath)`
 * edge is captured for `scripts/vitest_import_report`.
 */
export const kbnImportReportPlugin = (): Plugin => {
  const reportDir = process.env.KBN_VITEST_IMPORT_REPORT_DIR;
  if (!reportDir) {
    return { name: 'kbn:import-report-noop' };
  }

  const childrenByParent = new Map<string, Set<string>>();
  const testFiles = new Set<string>();
  let flushed = false;

  const recordEdge = (parent: string, child: string) => {
    let children = childrenByParent.get(parent);
    if (!children) {
      children = new Set<string>();
      childrenByParent.set(parent, children);
    }
    children.add(child);
  };

  const flush = () => {
    if (flushed || testFiles.size === 0) {
      return;
    }
    flushed = true;

    try {
      Fs.mkdirSync(reportDir, { recursive: true });
      for (const testPath of testFiles) {
        const visited = new Set<string>([testPath]);
        const modules: Array<[string, string | null]> = [];
        const queue: string[] = [testPath];

        while (queue.length > 0) {
          const current = queue.shift()!;
          const children = childrenByParent.get(current);
          if (!children) {
            continue;
          }
          for (const child of children) {
            if (!visited.has(child)) {
              visited.add(child);
              modules.push([child, current]);
              queue.push(child);
            }
          }
        }

        const hash = Crypto.createHash('sha256').update(testPath).digest('hex').slice(0, 12);
        const outPath = Path.join(reportDir, `${process.pid}-${hash}.json`);
        Fs.writeFileSync(outPath, JSON.stringify({ testPath, modules }));
      }
    } catch {
      // Best-effort reporting only.
    }
  };

  process.once('beforeExit', flush);
  process.once('exit', flush);

  return {
    name: 'kbn:import-report',
    enforce: 'pre',

    async resolveId(source, importer, options) {
      if (!importer || source.startsWith('\0') || importer.startsWith('\0')) {
        return null;
      }

      const [cleanImporter] = splitQuery(importer);
      if (TEST_FILE_RE.test(cleanImporter)) {
        testFiles.add(cleanImporter);
      }

      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.id.startsWith('\0')) {
        return null;
      }

      const [cleanTarget] = splitQuery(resolved.id);
      const recordedTarget =
        Path.isAbsolute(cleanTarget) || cleanTarget.startsWith('node:')
          ? cleanTarget
          : Path.join(REPO_ROOT, 'node_modules', cleanTarget);

      if (TEST_FILE_RE.test(recordedTarget)) {
        testFiles.add(recordedTarget);
      }

      recordEdge(cleanImporter, recordedTarget);
      return null;
    },

    load(id) {
      const [cleanId] = splitQuery(id);
      if (TEST_FILE_RE.test(cleanId)) {
        testFiles.add(cleanId);
      }
      return null;
    },

    buildEnd() {
      flush();
    },
  };
};
