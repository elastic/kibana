/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { TypeRegistry } from '@kbn/alerts-ui-shared/src/common/type_registry';
import { actionTypeRegistryMock } from '../../application/action_type_registry.mock';
import type { ActionTypeModel } from '../../types';
import { resolveConnectorTypeIcon } from './get_connector_type_icon';

const IN_TREE_TYPE_ID = '.slack2';

/** A registry holding a UI type with the given icon for each id. */
const createRegistry = (icons: Record<string, string> = {}) => {
  const registry = new TypeRegistry<ActionTypeModel>();
  Object.entries(icons).forEach(([id, iconClass]) =>
    registry.register(actionTypeRegistryMock.createMockActionTypeModel({ id, iconClass }))
  );
  return registry;
};

const basePath = { prepend: jest.fn((path: string) => `/base${path}`) };

describe('resolveConnectorTypeIcon', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('spec icon', () => {
    it('returns an EUI glyph spec icon as is', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: IN_TREE_TYPE_ID,
          specIcon: 'key',
          actionTypeRegistry: createRegistry(),
          basePath,
        })
      ).toBe('key');
      expect(basePath.prepend).not.toHaveBeenCalled();
    });

    it('prepends the base path to a relative internal URL', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: '.catalog-only',
          specIcon: '/internal/actions/icons/catalog-only',
          actionTypeRegistry: createRegistry(),
          basePath,
        })
      ).toBe('/base/internal/actions/icons/catalog-only');
      expect(basePath.prepend).toHaveBeenCalledWith('/internal/actions/icons/catalog-only');
    });

    it('returns a relative internal URL unchanged without a base path', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: '.catalog-only',
          specIcon: '/internal/actions/icons/catalog-only',
          actionTypeRegistry: createRegistry(),
        })
      ).toBe('/internal/actions/icons/catalog-only');
    });

    it.each(['//host/icon.svg', '/static/icon.svg', 'https://example.com/icon.svg'])(
      'does not prepend the base path to %s',
      (specIcon) => {
        expect(
          resolveConnectorTypeIcon({
            actionTypeId: '.catalog-only',
            specIcon,
            actionTypeRegistry: createRegistry(),
            basePath,
          })
        ).toBe(specIcon);
        expect(basePath.prepend).not.toHaveBeenCalled();
      }
    );

    it('falls through to the next source for a whitespace-only spec icon', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: '.legacy',
          specIcon: '   ',
          actionTypeRegistry: createRegistry({ '.legacy': 'logoEmail' }),
          basePath,
        })
      ).toBe('logoEmail');
      expect(basePath.prepend).not.toHaveBeenCalled();
    });

    it('wins over the in-tree icon and the registry icon', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: IN_TREE_TYPE_ID,
          specIcon: 'key',
          actionTypeRegistry: createRegistry({ [IN_TREE_TYPE_ID]: 'logoSlack' }),
        })
      ).toBe('key');
    });

    it.each(['', '   '])('ignores an empty spec icon (%j)', (specIcon) => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: IN_TREE_TYPE_ID,
          specIcon,
          actionTypeRegistry: createRegistry(),
        })
      ).toBe(ConnectorIconsMap.get(IN_TREE_TYPE_ID));
    });
  });

  describe('in-tree icon', () => {
    it('returns the in-tree icon when there is no spec icon', () => {
      const icon = ConnectorIconsMap.get(IN_TREE_TYPE_ID);

      expect(icon).toBeDefined();
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: IN_TREE_TYPE_ID,
          actionTypeRegistry: createRegistry({ [IN_TREE_TYPE_ID]: 'logoSlack' }),
        })
      ).toBe(icon);
    });
  });

  describe('registry icon', () => {
    it('returns the registered iconClass for a type without a spec or in-tree icon', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: '.legacy',
          actionTypeRegistry: createRegistry({ '.legacy': 'logoEmail' }),
        })
      ).toBe('logoEmail');
    });
  });

  describe('default icon', () => {
    it('returns plugs when nothing else matches', () => {
      expect(
        resolveConnectorTypeIcon({
          actionTypeId: '.unknown',
          actionTypeRegistry: createRegistry(),
        })
      ).toBe('plugs');
    });
  });
});
