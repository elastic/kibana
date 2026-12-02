/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDeprecationsForGlobalSettings } from '@kbn/core-test-helpers-deprecations-getters';
import { coreDeprecationProvider } from './core_deprecations';

const initialEnv = { ...process.env };

const applyCoreDeprecations = (settings?: Record<string, any>) =>
  getDeprecationsForGlobalSettings({ provider: coreDeprecationProvider, settings });

describe('core deprecations', () => {
  beforeEach(() => {
    process.env = { ...initialEnv };
  });

  describe('server.cors', () => {
    it('renames server.cors to server.cors.enabled', () => {
      const { migrated } = applyCoreDeprecations({
        server: { cors: true },
      });
      expect(migrated.server.cors).toEqual({ enabled: true });
    });

    it('logs a warning message about server.cors renaming', () => {
      const { messages, levels } = applyCoreDeprecations({
        server: { cors: true },
      });
      expect(messages).toMatchInlineSnapshot(`
        Array [
          "\\"server.cors\\" is deprecated and has been replaced by \\"server.cors.enabled\\"",
        ]
      `);
      expect(levels).toMatchInlineSnapshot(`
        Array [
          "warning",
        ]
      `);
    });

    it('does not log deprecation message when server.cors.enabled set', () => {
      const { migrated, messages } = applyCoreDeprecations({
        server: { cors: { enabled: true } },
      });
      expect(migrated.server.cors).toEqual({ enabled: true });
      expect(messages.length).toBe(0);
    });
  });

  describe('rewriteBasePath', () => {
    it('logs a warning is server.basePath is set and server.rewriteBasePath is not', () => {
      const { messages, levels } = applyCoreDeprecations({
        server: {
          basePath: 'foo',
        },
      });
      expect(messages).toMatchInlineSnapshot(`
        Array [
          "You should set server.basePath along with server.rewriteBasePath. Starting in 7.0, Kibana will expect that all requests start with server.basePath rather than expecting you to rewrite the requests in your reverse proxy. Set server.rewriteBasePath to false to preserve the current behavior and silence this warning.",
        ]
      `);
      expect(levels).toMatchInlineSnapshot(`
        Array [
          "warning",
        ]
      `);
    });

    it('does not log a warning if both server.basePath and server.rewriteBasePath are unset', () => {
      const { messages } = applyCoreDeprecations({
        server: {},
      });
      expect(messages).toHaveLength(0);
    });

    it('does not log a warning if both server.basePath and server.rewriteBasePath are set', () => {
      const { messages } = applyCoreDeprecations({
        server: {
          basePath: 'foo',
          rewriteBasePath: true,
        },
      });
      expect(messages).toHaveLength(0);
    });
  });

  describe('xpack.searchPlayground', () => {
    it('removes the unused settings and logs a warning', () => {
      const { migrated, messages, levels } = applyCoreDeprecations({
        xpack: { searchPlayground: { enabled: false, ui: { enabled: false }, other: 'x' } },
      });
      expect(migrated).toEqual({});
      expect(messages).toEqual(['You no longer need to configure "xpack.searchPlayground".']);
      expect(levels).toEqual(['warning']);
    });

    it('does not log a warning when the settings are unset', () => {
      const { messages } = applyCoreDeprecations({ xpack: {} });
      expect(messages).toHaveLength(0);
    });
  });

  describe('xpack.searchNotebooks', () => {
    it('removes the unused settings and logs a warning', () => {
      const { migrated, messages, levels } = applyCoreDeprecations({
        xpack: {
          searchNotebooks: {
            enabled: false,
            catalog: { url: 'https://example.com/catalog.json', ttl: 900, errorTTL: 3600 },
          },
        },
      });
      expect(migrated).toEqual({});
      expect(messages).toEqual(['You no longer need to configure "xpack.searchNotebooks".']);
      expect(levels).toEqual(['warning']);
    });

    it('removes the legacy xpack.search.notebooks settings and keeps other xpack.search settings', () => {
      const { migrated, messages, levels } = applyCoreDeprecations({
        xpack: {
          search: {
            notebooks: { catalog: { url: 'https://example.com/catalog.json' } },
            other: 'x',
          },
        },
      });
      expect(migrated).toEqual({ xpack: { search: { other: 'x' } } });
      expect(messages).toEqual(['You no longer need to configure "xpack.search.notebooks".']);
      expect(levels).toEqual(['warning']);
    });

    it('does not log a warning when the settings are unset', () => {
      const { messages } = applyCoreDeprecations({ xpack: { search: {} } });
      expect(messages).toHaveLength(0);
    });
  });

  describe('xpack.inbox', () => {
    it('removes the unused settings and logs a warning', () => {
      const { migrated, messages, levels } = applyCoreDeprecations({
        xpack: { inbox: { enabled: true } },
      });
      expect(migrated).toEqual({});
      expect(messages).toEqual(['You no longer need to configure "xpack.inbox".']);
      expect(levels).toEqual(['warning']);
    });

    it('does not log a warning when the settings are unset', () => {
      const { messages } = applyCoreDeprecations({ xpack: {} });
      expect(messages).toHaveLength(0);
    });
  });
});
