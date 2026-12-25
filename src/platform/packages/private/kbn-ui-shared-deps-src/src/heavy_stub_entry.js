/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Anonymous pages load this bundle instead of heavy_entry.js. A module may import and read
// an editor dependency (React Refresh reads every export in development), but calling,
// rendering or constructing one throws, so the page fails with a clear message.
const createStub = (path) => {
  const fail = () => {
    throw new Error(`${path} is not loaded on anonymous pages.`);
  };
  return new Proxy(function stub() {}, {
    get: (target, key) => {
      if (key === '__esModule') return true;
      if (typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === '$$typeof') {
        return undefined;
      }
      if (key === 'prototype' || key === 'name' || key === 'length') return target[key];
      return createStub(`${path}.${String(key)}`);
    },
    apply: fail,
    construct: fail,
  });
};

export const KbnMonaco = createStub('@kbn/monaco');
export const MonacoBarePluginApi = createStub('@kbn/monaco');
export const KbnCodeEditor = createStub('@kbn/code-editor');
export const KbnEsqlAst = createStub('@kbn/esql-language');
