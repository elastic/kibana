/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import Path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '.json'];

const thisDir = Path.dirname(fileURLToPath(import.meta.url));
const repoRoot = Path.resolve(thisDir, '../../../../../..');
const pkgMapPath = Path.resolve(
  repoRoot,
  'src/platform/packages/private/kbn-repo-packages/package-map.json'
);

const require = createRequire(import.meta.url);
const { transformSync } = require('@swc/core');

let pkgMap;
const getPkgMap = () => {
  if (!pkgMap) {
    try {
      pkgMap = new Map(JSON.parse(Fs.readFileSync(pkgMapPath, 'utf8')));
    } catch {
      pkgMap = new Map();
    }
  }
  return pkgMap;
};

const isFile = (filePath) => {
  try {
    return Fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
};

const isDir = (dirPath) => {
  try {
    return Fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
};

const resolvePath = (basePath) => {
  if (isFile(basePath)) {
    return basePath;
  }
  for (const ext of EXTENSIONS) {
    if (isFile(`${basePath}${ext}`)) {
      return `${basePath}${ext}`;
    }
  }
  if (isDir(basePath)) {
    const pkgJson = Path.join(basePath, 'package.json');
    if (isFile(pkgJson)) {
      try {
        const parsed = JSON.parse(Fs.readFileSync(pkgJson, 'utf8'));
        if (typeof parsed.main === 'string') {
          const mainResolved = resolvePath(Path.resolve(basePath, parsed.main));
          if (mainResolved) {
            return mainResolved;
          }
        }
      } catch {
        // Ignore malformed package.json and fall back to index probing.
      }
    }
    for (const ext of EXTENSIONS) {
      const idx = Path.join(basePath, `index${ext}`);
      if (isFile(idx)) {
        return idx;
      }
    }
  }
  return undefined;
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@kbn/')) {
      const [, id, ...sub] = specifier.split('/');
      const map = getPkgMap();
      const pkgRel = map.get(`@kbn/${id}`);
      if (pkgRel) {
        const resolved = resolvePath(Path.resolve(repoRoot, pkgRel, ...sub));
        if (resolved) {
          return {
            url: pathToFileURL(resolved).href,
            shortCircuit: true,
          };
        }
      }
    }

    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (
        (specifier === '.' ||
          specifier === '..' ||
          specifier.startsWith('./') ||
          specifier.startsWith('../')) &&
        context.parentURL?.startsWith('file:')
      ) {
        const parentDir = Path.dirname(fileURLToPath(context.parentURL));
        const resolved = resolvePath(Path.resolve(parentDir, specifier));
        if (resolved) {
          return {
            url: pathToFileURL(resolved).href,
            shortCircuit: true,
          };
        }
      }

      throw error;
    }
  },

  load(url, context, nextLoad) {
    if (url.startsWith('file:') && !url.includes('/node_modules/')) {
      const filePath = fileURLToPath(url);
      if (filePath.endsWith('.ts') || filePath.endsWith('.tsx') || filePath.endsWith('.mts')) {
        const source = Fs.readFileSync(filePath, 'utf8');
        const { code } = transformSync(source, {
          filename: filePath,
          swcrc: false,
          configFile: false,
          module: { type: 'commonjs' },
          jsc: {
            target: 'es2022',
            parser: {
              syntax: 'typescript',
              tsx: filePath.endsWith('.tsx'),
              decorators: true,
            },
          },
        });
        return {
          format: 'commonjs',
          source: code,
          shortCircuit: true,
        };
      }
    }

    return nextLoad(url, context);
  },
});
