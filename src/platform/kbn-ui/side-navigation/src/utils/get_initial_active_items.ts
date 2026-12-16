/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  MenuItem,
  NavigationStructure,
  SecondaryMenuItem,
  SecondaryMenuSection,
} from '../../types';

export interface ActiveItemsState {
  primaryItem: MenuItem | null;
  secondaryItem: SecondaryMenuItem | null;
}

/**
 * Find a secondary item by id within a section, looking at both its flat items
 * and any sub-group items (one extra nesting level). Sub-group items must be
 * discoverable here or the panel would close when one is the active page.
 */
const findSecondaryItemInSection = (
  section: SecondaryMenuSection,
  activeItemId: string
): SecondaryMenuItem | undefined =>
  section.items.find((item) => item.id === activeItemId) ??
  section.subGroups?.flatMap((subGroup) => subGroup.items).find((item) => item.id === activeItemId);

/**
 * Utility function to determine the active menu items based on the `activeItemId`.
 *
 * @param items - the navigation structure.
 * @param activeItemId - the active item ID.
 * @returns the active items state including: `primaryItem` and `secondaryItem`.
 */
export const getActiveItems = (
  items: NavigationStructure,
  activeItemId?: string
): ActiveItemsState => {
  if (!activeItemId) {
    return { primaryItem: null, secondaryItem: null };
  }

  // Search structural secondary items only. Supplementary rows do not own active state.
  for (const primary of [...items.primaryItems, ...(items.overflowItems ?? [])]) {
    if (!primary.sections) continue;

    for (const section of primary.sections) {
      const secondaryItem = findSecondaryItemInSection(section, activeItemId);
      if (secondaryItem) {
        return { primaryItem: primary, secondaryItem };
      }
    }
  }

  // Search the secondary items of footer items
  for (const footer of items.footerItems) {
    if (!footer.sections) continue;

    for (const section of footer.sections) {
      const secondaryItem = findSecondaryItemInSection(section, activeItemId);
      if (secondaryItem) {
        return { primaryItem: footer, secondaryItem };
      }
    }
  }

  // Search the primary and overflow menu items using their IDs
  const primaryItem = [...items.primaryItems, ...(items.overflowItems ?? [])].find(
    (item) => item.id === activeItemId
  );
  if (primaryItem) {
    return { primaryItem, secondaryItem: null };
  }

  // Search the footer items using their IDs
  const footerItem = items.footerItems.find((item) => item.id === activeItemId);
  if (footerItem) {
    return { primaryItem: footerItem, secondaryItem: null };
  }

  return { primaryItem: null, secondaryItem: null };
};
