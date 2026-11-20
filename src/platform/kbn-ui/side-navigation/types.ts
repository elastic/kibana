/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IconType } from '@elastic/eui';

export type BadgeType = 'beta' | 'techPreview' | 'new';

/**
 * A navigation item within a secondary/nested menu.
 * Secondary items appear when a primary menu item with sections is clicked or hovered.
 */
export interface SecondaryMenuItem {
  /**
   * The URL for the menu item link.
   */
  href: string;
  /**
   * The unique identifier of the menu item.
   */
  id: string;
  /**
   * The label to display for the menu item.
   */
  label: string;
  /**
   * (optional) `data-test-subj` attribute for testing and tracking purposes.
   */
  'data-test-subj'?: string;
  /**
   * (optional) The type of badge shown next to the item (e.g. `beta`, `techPreview`, `new`).
   */
  badgeType?: BadgeType;
  /**
   * (optional) Whether the link opens in a new tab.
   */
  isExternal?: boolean;
  /**
   * (optional) The icon shown before the label.
   */
  iconType?: IconType;
  /**
   * (optional) A button shown at the end of the item on hover and focus, e.g. to remove the item
   * from a user-managed list.
   */
  action?: SecondaryMenuItemAction;
}

/**
 * A button shown at the end of a secondary menu item.
 */
export interface SecondaryMenuItemAction {
  iconType: IconType;
  /**
   * Accessible label; also shown as the tooltip.
   */
  label: string;
  onClick: () => void;
}

/**
 * What a section shows when it has no items.
 */
export interface SecondaryMenuSectionEmptyState {
  iconType?: IconType;
  message: string;
}

/**
 * A section grouping within a secondary menu.
 * Sections help organize related secondary menu items with optional headers.
 */
export interface SecondaryMenuSection {
  /**
   * The unique identifier of the secondary menu section.
   */
  id: string;
  /**
   * The items contained in the secondary menu section.
   */
  items: SecondaryMenuItem[];
  /**
   * (optional) The label to display for the secondary menu section.
   */
  label?: string;
  /**
   * (optional) Page the items behind "Show more". For dynamic lists; static navigation shows all links.
   */
  isPaginated?: boolean;
  /**
   * (optional) Shown instead of the items when there are none. Without it, an empty section is
   * not rendered.
   */
  emptyState?: SecondaryMenuSectionEmptyState;
}

/**
 * A primary navigation menu item that appears in the main navigation sidebar.
 * Can optionally contain nested secondary menu sections.
 */
export interface MenuItem {
  /**
   * The URL for the menu item link.
   */
  href: string;
  /**
   * The icon to display for the menu item.
   */
  iconType: IconType;
  /**
   * The unique identifier of the menu item.
   */
  id: string;
  /**
   * The label to display for the menu item.
   */
  label: string;
  /**
   * (optional) Override for the secondary menu/panel header title. Defaults to `label` when omitted.
   */
  secondaryMenuTitle?: string;
  /**
   * (optional) `data-test-subj` attribute for testing and tracking purposes.
   */
  'data-test-subj'?: string;
  /**
   * (optional) The type of badge shown next to the item (e.g. `beta`, `techPreview`, `new`).
   */
  badgeType?: BadgeType;
  /**
   * (optional) Secondary menu structural sections shown in the expanded side panel.
   * Also used as popover content.
   */
  sections?: SecondaryMenuSection[];
  /**
   * (optional) Supplementary sections appended to the hover popover and, when `sections` are set,
   * the expanded side panel. Does not open the expanded side panel. Not shown in More.
   */
  supplementarySections?: SecondaryMenuSection[];
  /**
   * (optional) Structural section pinned to the bottom of the expanded side panel, e.g. for the
   * feature's settings. Its items show their icon. In the popover and in More, it follows the other
   * sections.
   */
  footerSection?: SecondaryMenuSection;
}

/**
 * The complete navigation structure containing primary, overflow, and footer menu items.
 * This is the main data structure passed to the Navigation component.
 */
export interface NavigationStructure {
  /**
   * The items to be displayed in the navigation footer.
   */
  footerItems: MenuItem[];
  /**
   * Items that are always placed in the overflow ("More") menu.
   */
  overflowItems?: MenuItem[];
  /**
   * The primary navigation items displayed in the navigation main menu.
   */
  primaryItems: MenuItem[];
}

export interface MenuCalculations {
  /**
   * The total available height (in pixels) for the menu rendering.
   */
  availableHeight: number;
  /**
   * The gap (in pixels) between the menu items.
   */
  itemGap: number;
  /**
   * The maximum number of menu items that can be displayed in the navigation menu.
   */
  maxVisibleItems: number;
}
