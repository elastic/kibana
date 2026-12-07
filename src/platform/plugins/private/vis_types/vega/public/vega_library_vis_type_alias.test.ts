/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VisualizationSavedObject } from '@kbn/visualizations-plugin/common';
import { VEGA_VIS_NAME } from '@kbn/vega-constants';
import { VEGA_SAVED_OBJECT_TYPE } from '../common/constants';
import { VegaIcon } from './vega_icon';
import { getVegaLibraryVisTypeAlias } from './vega_library_vis_type_alias';

const getAlias = (overrides: Partial<Parameters<typeof getVegaLibraryVisTypeAlias>[0]> = {}) =>
  getVegaLibraryVisTypeAlias({
    openLibraryEditor: jest.fn(),
    openLegacyVisualization: jest.fn(),
    isLegacyListingEnabled: () => true,
    ...overrides,
  });

const legacyVegaVisualization: VisualizationSavedObject = {
  id: 'legacy-1',
  type: 'visualization',
  attributes: {
    title: 'Legacy chart',
    description: 'A legacy chart',
    visState: JSON.stringify({ type: VEGA_VIS_NAME, params: { spec: '{}' } }),
  },
  references: [],
  updatedAt: '2026-10-23T19:44:56.091Z',
  managed: false,
};

describe('getVegaLibraryVisTypeAlias', () => {
  it('lists library items next to legacy ones, but hides them from create menus', () => {
    const alias = getAlias();

    expect(alias).toEqual(
      expect.objectContaining({
        name: 'vegaLibrary',
        disableCreate: true,
        appExtensions: {
          visualizations: expect.objectContaining({ docTypes: [VEGA_SAVED_OBJECT_TYPE] }),
        },
      })
    );
  });

  it('opens the library editor for a listed item', () => {
    const openLibraryEditor = jest.fn();
    const { toListItem } = getAlias({ openLibraryEditor }).appExtensions.visualizations;

    const listItem = toListItem({
      id: 'item-1',
      type: VEGA_SAVED_OBJECT_TYPE,
      attributes: { title: 'My chart', description: 'A chart' },
      references: [],
      updatedAt: '2026-10-23T19:44:56.091Z',
      managed: true,
    });

    expect(listItem).toEqual(
      expect.objectContaining({
        id: 'item-1',
        title: 'My chart',
        description: 'A chart',
        updatedAt: '2026-10-23T19:44:56.091Z',
        managed: true,
        icon: VegaIcon,
        savedObjectType: VEGA_SAVED_OBJECT_TYPE,
        editor: { onEdit: openLibraryEditor },
      })
    );
  });

  describe('legacy Vega visualizations', () => {
    it('lists them under the Vega type with a legacy badge', () => {
      const { legacy } = getAlias().appExtensions.visualizations;

      expect(legacy.visTypes).toEqual([VEGA_VIS_NAME]);
      expect(legacy.toListItem(legacyVegaVisualization)).toEqual(
        expect.objectContaining({
          id: 'legacy-1',
          title: 'Legacy chart',
          description: 'A legacy chart',
          updatedAt: '2026-10-23T19:44:56.091Z',
          icon: VegaIcon,
          typeTitle: 'Vega',
          isLegacy: true,
          savedObjectType: 'visualization',
        })
      );
    });

    it('opens one in the library editor as a new item', () => {
      const openLegacyVisualization = jest.fn();
      const { legacy } = getAlias({ openLegacyVisualization }).appExtensions.visualizations;

      const listItem = legacy.toListItem(legacyVegaVisualization);

      expect(listItem?.editor).toEqual({ onEdit: openLegacyVisualization });
    });

    it('leaves them as regular visualizations when legacy panel replacement is off', () => {
      const { legacy } = getAlias({ isLegacyListingEnabled: () => false }).appExtensions
        .visualizations;

      expect(legacy.toListItem(legacyVegaVisualization)).toBeUndefined();
    });
  });
});
