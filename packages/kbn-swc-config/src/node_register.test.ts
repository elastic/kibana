/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import vm from 'node:vm';
import { transformSync } from '@swc/core';
import { getJestSwcConfig } from '../jest';
import { getNodeSwcConfig } from './node';
import { getNodeRegisterSwcConfig } from './node_register';

describe('getNodeRegisterSwcConfig', () => {
  it('uses the ecmascript parser for JavaScript files', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.js');

    expect(config.jsc.parser).toEqual({
      syntax: 'ecmascript',
      jsx: true,
      decorators: true,
    });
  });

  it('uses the TypeScript parser for TypeScript files', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts');

    expect(config.jsc.parser).toEqual({
      syntax: 'typescript',
      tsx: false,
      decorators: true,
    });
  });

  it('enables TSX parsing for TSX files', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.tsx');

    expect(config.jsc.parser).toEqual({
      syntax: 'typescript',
      tsx: true,
      decorators: true,
    });
  });

  it('omits the React transform for TypeScript files without JSX', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts');

    expect(config.jsc.transform.react).toBeUndefined();
  });

  it('keeps the React transform for TSX and JavaScript files', () => {
    const tsxConfig = getNodeRegisterSwcConfig('/repo/example.tsx');
    const jsConfig = getNodeRegisterSwcConfig('/repo/example.js');

    expect(tsxConfig.jsc.transform.react).toEqual({
      runtime: 'automatic',
      development: process.env.NODE_ENV !== 'production',
      importSource: '@emotion/react',
    });
    expect(jsConfig.jsc.transform.react).toEqual(tsxConfig.jsc.transform.react);
  });

  it('outputs CommonJS without preserving dynamic imports', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts');

    expect(config.module).toEqual({ type: 'commonjs' });
  });

  it('disables external SWC config loading', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts');

    expect(config.swcrc).toBe(false);
    expect(config.configFile).toBe(false);
  });

  it('returns source maps for runtime stack traces', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts');

    expect(config.sourceMaps).toBe(true);
    expect(config.inlineSourcesContent).toBe(true);
  });

  it('can omit inline source content when source maps are cached separately', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts', { inlineSourcesContent: false });

    expect(config.sourceMaps).toBe(true);
    expect(config.inlineSourcesContent).toBe(false);
  });

  it('can inline source maps when the caller is not caching them separately', () => {
    const config = getNodeRegisterSwcConfig('/repo/example.ts', { inlineSourceMaps: true });

    expect(config.sourceMaps).toBe('inline');
    expect(config.inlineSourcesContent).toBe(true);
  });
});

describe.each([
  ['runtime', (source: string) => getNodeRegisterSwcConfig('/repo/barrel.ts', { source })],
  [
    'distribution',
    (source: string) => getNodeSwcConfig('/repo/barrel.ts', { production: true, source }),
  ],
  ['Jest', (source: string) => getJestSwcConfig('/repo/barrel.ts', { source })],
] as const)('%s named re-exports', (_name, getConfig) => {
  it('loads only the selected leaf while retaining local declarations and live aliases', () => {
    const source = `
      export { value as current } from './first';
      export { default as main } from './second';
      export const local = 'local';
    `;
    const first = { value: 1 };
    const second = { __esModule: true, default: 'main' };
    const load = jest.fn((request: string) => {
      if (request === './first') return first;
      if (request === './second') return second;
      return require(request);
    });
    const exports = {};

    vm.runInNewContext(transformSync(source, getConfig(source)).code, {
      exports,
      require: (request: string) =>
        request.startsWith('@swc/helpers/') ? require(request) : load(request),
    });

    expect(Object.keys(exports)).toEqual(['current', 'local', 'main']);
    expect(Reflect.get(exports, 'local')).toBe('local');
    expect(load).not.toHaveBeenCalled();
    expect(Reflect.get(exports, 'current')).toBe(1);
    first.value = 2;
    expect(Reflect.get(exports, 'current')).toBe(2);
    expect(load).toHaveBeenCalledTimes(1);
    expect(Reflect.get(exports, 'main')).toBe('main');
    expect(load).toHaveBeenCalledWith('./second');
  });
});

describe('named re-export eligibility', () => {
  it.each([
    `import { value } from './dependency'; export { value as other } from './dependency';`,
    `import './dependency'; export { value } from './dependency';`,
    `export * from './dependency'; export { value } from './dependency';`,
    `export * as namespace from './dependency'; export { value } from './dependency';`,
    `export { value } from './dependency'; export const load = () => require('./dependency');`,
    `export type { Type } from './dependency';`,
    `export { type Type } from './dependency';`,
  ])('keeps explicit eager uses and type-only exports out of lazy loading', (source) => {
    expect(getNodeRegisterSwcConfig('/repo/barrel.ts', { source }).module).toEqual({
      type: 'commonjs',
    });
  });

  it('allows type-only imports alongside a runtime re-export', () => {
    const source = `
      import type { Type } from './dependency';
      import { type Other } from './dependency';
      export { value, type Type } from './dependency';
    `;

    expect(getNodeRegisterSwcConfig('/repo/barrel.ts', { source }).module).toEqual({
      type: 'commonjs',
      lazy: ['./dependency'],
    });
  });

  it('keeps transformed third-party files eager', () => {
    expect(
      getNodeRegisterSwcConfig('/repo/node_modules/library/index.js', {
        source: `export { value } from './dependency';`,
      }).module
    ).toEqual({ type: 'commonjs' });
  });
});
