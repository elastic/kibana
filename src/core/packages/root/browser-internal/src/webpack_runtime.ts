/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type ChunkLoader = (chunkId: string | number) => Promise<unknown>;

/** Access to the chunk loading of the bundler runtime that loaded this module. */
export interface WebpackRuntime {
  getChunkLoader(): ChunkLoader;
  setChunkLoader(chunkLoader: ChunkLoader): void;
  getPublicPath(): string;
  setPublicPath(publicPath: string): void;
}

// Free variables the bundler replaces with its runtime (`__webpack_require__.e` and `__webpack_require__.p`).
declare let __webpack_chunk_load__: ChunkLoader;
declare let __webpack_public_path__: string;

/** Returns the bundler runtime, or `undefined` when the module isn't bundled (i.e. in Jest). */
export const getWebpackRuntime = (): WebpackRuntime | undefined => {
  if (typeof __webpack_chunk_load__ !== 'function') {
    return undefined;
  }
  return {
    getChunkLoader: () => __webpack_chunk_load__,
    setChunkLoader: (chunkLoader) => {
      __webpack_chunk_load__ = chunkLoader;
    },
    getPublicPath: () => __webpack_public_path__,
    setPublicPath: (publicPath) => {
      __webpack_public_path__ = publicPath;
    },
  };
};
