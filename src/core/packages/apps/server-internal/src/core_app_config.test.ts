/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { applyDeprecations, configDeprecationFactory } from '@kbn/config';
import { configDeprecationsMock } from '@kbn/config-mocks';
import { config, CoreAppConfig } from './core_app_config';

const applyCoreAppDeprecations = (settings: Record<string, unknown> = {}) => {
  const deprecations = config.deprecations!(configDeprecationFactory);
  const messages: string[] = [];
  const { config: migrated } = applyDeprecations(
    settings,
    deprecations.map((deprecation) => ({
      deprecation,
      path: config.path,
      context: configDeprecationsMock.createContext(),
    })),
    () =>
      ({ message }) => {
        messages.push(message);
      }
  );
  return { messages, migrated };
};

describe('CoreApp Config', () => {
  test('set correct defaults', () => {
    const configValue = new CoreAppConfig(config.schema.validate({}));
    expect(configValue).toMatchInlineSnapshot(`
      CoreAppConfig {
        "allowDynamicConfigOverrides": false,
      }
    `);
  });

  describe('deprecations', () => {
    it.each([true, false])('drops `skipBundleRoutesIfCdnEnabled: %s` and warns once', (value) => {
      const { messages, migrated } = applyCoreAppDeprecations({
        coreApp: { skipBundleRoutesIfCdnEnabled: value, allowDynamicConfigOverrides: true },
      });

      expect(migrated).toEqual({ coreApp: { allowDynamicConfigOverrides: true } });
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain('coreApp.skipBundleRoutesIfCdnEnabled');
    });

    it('does not warn when `skipBundleRoutesIfCdnEnabled` is not set', () => {
      const { messages, migrated } = applyCoreAppDeprecations({
        coreApp: { allowDynamicConfigOverrides: true },
      });

      expect(migrated).toEqual({ coreApp: { allowDynamicConfigOverrides: true } });
      expect(messages).toEqual([]);
    });
  });
});
