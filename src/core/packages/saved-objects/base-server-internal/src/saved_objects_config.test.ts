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

import { savedObjectsConfig } from './saved_objects_config';

const deprecationContext = configDeprecationsMock.createContext();

const applySavedObjectsDeprecations = (settings: Record<string, unknown> = {}) => {
  const deprecations = savedObjectsConfig.deprecations!(configDeprecationFactory);
  const messages: string[] = [];
  const { config: migrated } = applyDeprecations(
    settings,
    deprecations.map((deprecation) => ({
      deprecation,
      path: 'savedObjects',
      context: deprecationContext,
    })),
    () =>
      ({ message }) => {
        messages.push(message);
      }
  );
  return { messages, migrated };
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

  it('does not warn when `enableAccessControl` is not set', () => {
    const { messages, migrated } = applySavedObjectsDeprecations({
      savedObjects: { maxImportExportSize: 5 },
    });

    expect(migrated).toEqual({ savedObjects: { maxImportExportSize: 5 } });
    expect(messages).toEqual([]);
  });
});
