/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

import type { Plugin } from 'vite';
import * as DotText from '@kbn/dot-text';
import * as Peggy from '@kbn/peggy';

import { splitQuery } from './kbn_resolver_plugin';

const VIRTUAL_STUB_PREFIX = '\0kbn-vitest-asset:';

const STATIC_MEDIA_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.eot',
  '.otf',
  '.webp',
  '.svg',
  '.ttf',
  '.woff',
  '.woff2',
  '.mp4',
  '.webm',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.oga',
]);

const STYLE_EXTENSIONS = new Set(['.css', '.less', '.scss']);
const RAW_TEXT_EXTENSIONS = new Set(['.yaml', '.yml', '.txt', '.html']);

const CSS_MODULE_STUB_SOURCE = `
const proxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === '__esModule') {
        return false;
      }
      return typeof prop === 'symbol' ? undefined : String(prop);
    },
  }
);
export default proxy;
`;

const STYLE_STUB_SOURCE = 'export default {};\n';
const FILE_STUB_SOURCE = "export default 'test-file-stub';\n";
const WORKER_STUB_SOURCE = `
class WorkerMock {
  onmessage = null;
  onerror = null;
  postMessage() {}
  terminate() {}
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return false;
  }
}
export default WorkerMock;
`;

const isRawQuery = (query: string): boolean => query === '?raw' || query.includes('raw');
const isAsUrlQuery = (query: string): boolean => query === '?asUrl' || query.includes('asUrl');
const isWorkerQuery = (query: string): boolean => query === '?worker' || query.includes('worker');

const makeVirtualStubId = (
  kind: 'css-module' | 'style' | 'file' | 'worker',
  source: string
): string => `${VIRTUAL_STUB_PREFIX}${kind}:${source}`;

/**
 * Vite plugin handling Kibana non-JS test imports: `.peggy` grammars via `@kbn/peggy`,
 * `.text` via `@kbn/dot-text`, raw `.yaml`/`.yml`/`.txt`/`.html`, CSS/CSS-module stubs,
 * static media/`?asUrl` stubs, and editor/web worker stubs.
 */
export const kbnAssetsPlugin = (): Plugin => ({
  name: 'kbn:assets',
  enforce: 'pre',

  resolveId(source) {
    if (source.startsWith('\0')) {
      return null;
    }

    const [cleanSource, query] = splitQuery(source);

    if (isAsUrlQuery(query)) {
      return makeVirtualStubId('file', source);
    }

    if (isWorkerQuery(query)) {
      return makeVirtualStubId('worker', source);
    }

    const ext = Path.extname(cleanSource).toLowerCase();
    if (!ext) {
      return null;
    }

    const basename = Path.basename(cleanSource, ext);

    if ((ext === '.css' || ext === '.scss') && basename.endsWith('.module')) {
      return makeVirtualStubId('css-module', cleanSource);
    }

    if (STYLE_EXTENSIONS.has(ext) && !isRawQuery(query)) {
      return makeVirtualStubId('style', cleanSource);
    }

    if (STATIC_MEDIA_EXTENSIONS.has(ext) && !isRawQuery(query)) {
      return makeVirtualStubId('file', cleanSource);
    }

    if (ext === '.worker' && basename.endsWith('.editor')) {
      return makeVirtualStubId('worker', cleanSource);
    }

    return null;
  },

  load(id) {
    if (id.startsWith(VIRTUAL_STUB_PREFIX)) {
      const rest = id.slice(VIRTUAL_STUB_PREFIX.length);
      if (rest.startsWith('css-module:')) {
        return CSS_MODULE_STUB_SOURCE;
      }
      if (rest.startsWith('style:')) {
        return STYLE_STUB_SOURCE;
      }
      if (rest.startsWith('file:')) {
        return FILE_STUB_SOURCE;
      }
      if (rest.startsWith('worker:')) {
        return WORKER_STUB_SOURCE;
      }
      return null;
    }

    const [cleanId, query] = splitQuery(id);
    if (query) {
      return null;
    }

    const ext = Path.extname(cleanId).toLowerCase();

    if (ext === '.peggy') {
      const content = Fs.readFileSync(cleanId, 'utf8');
      const { source } = Peggy.getJsSourceSync({
        content,
        path: cleanId,
        format: 'esm',
        optimize: 'speed',
      });
      return { code: source, map: null };
    }

    if (ext === '.text') {
      const content = Fs.readFileSync(cleanId, 'utf8');
      const { source } = DotText.getJsSourceSync({
        content,
        path: cleanId,
      });
      const esmSource = source.replace(/^module\.exports\s*=\s*/, 'export default ');
      return { code: esmSource, map: null };
    }

    if (RAW_TEXT_EXTENSIONS.has(ext)) {
      const content = Fs.readFileSync(cleanId, 'utf8');
      return { code: `export default ${JSON.stringify(content)};\n`, map: null };
    }

    return null;
  },
});
