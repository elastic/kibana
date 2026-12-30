/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeprecatedConfigDetails } from '@kbn/config';
import { applyDeprecations, configDeprecationFactory } from '@kbn/config';
import { configDeprecationsMock } from '@kbn/config-mocks';

import { savedObjectsConfig } from './saved_objects_config';

const deprecationContext = configDeprecationsMock.createContext();

const applySavedObjectsDeprecations = (settings: Record<string, unknown> = {}) => {
  const deprecations = savedObjectsConfig.deprecations!(configDeprecationFactory);
  const details: DeprecatedConfigDetails[] = [];
  const { config: migrated } = applyDeprecations(
    settings,
    deprecations.map((deprecation) => ({
      deprecation,
      path: 'savedObjects',
      context: deprecationContext,
    })),
    () => (deprecation) => {
      details.push(deprecation);
    }
  );
  return {
    deprecations: details,
    messages: details.map(({ message }) => message),
    migrated,
  };
};

describe('savedObjects config deprecations', () => {
  it.each([true, false])('drops `enableAccessControl: %s` and warns once', (value) => {
    const { messages, migrated } = applySavedObjectsDeprecations({
      savedObjects: { enableAccessControl: value, maxImportExportSize: 5 },
    });

    expect(migrated).toEqual({ savedObjects: { maxImportExportSize: 5 } });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('savedObjects.enableAccessControl');
  });

  it.each([true, false])(
    'keeps `allowUnsafeFindAggregations: %s` and reports a critical deprecation for 10.0.0',
    (value) => {
      const { deprecations, migrated } = applySavedObjectsDeprecations({
        savedObjects: { allowUnsafeFindAggregations: value, maxImportExportSize: 5 },
      });

      expect(migrated).toEqual({
        savedObjects: { allowUnsafeFindAggregations: value, maxImportExportSize: 5 },
      });
      expect(deprecations).toHaveLength(1);
      expect(deprecations[0]).toEqual(
        expect.objectContaining({
          configPath: 'savedObjects.allowUnsafeFindAggregations',
          level: 'critical',
          message: expect.stringContaining('10.0.0'),
          correctiveActions: {
            manualSteps: [
              expect.stringContaining('GET /api/saved_objects/_find'),
              expect.stringContaining('savedObjects.allowUnsafeFindAggregations'),
            ],
          },
        })
      );
      expect(deprecations[0].message).toContain('private space IDs and encrypted attributes');
    }
  );

  it('does not warn when deprecated settings are not set', () => {
    const { deprecations, migrated } = applySavedObjectsDeprecations({
      savedObjects: { maxImportExportSize: 5 },
    });

    expect(migrated).toEqual({ savedObjects: { maxImportExportSize: 5 } });
    expect(deprecations).toEqual([]);
  });
});
