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
   * (optional) Right-aligned notification count (e.g. active alerts). Values
   * from 10,000 render as `10k`; above 10,000 as `10k+`. Omit or `0` hides the badge.
   */
  notificationCount?: number;
  /**
   * (optional) Destination when the notification badge is clicked. When set,
   * the badge is interactive and does not trigger the parent item's href.
   */
  notificationHref?: string;
  /**
   * (optional) Inventoried resource total (hollow badge). Shown to the left of
   * {@link notificationCount} when both are present.
   */
  inventoryCount?: number;
  /**
   * (optional) Of {@link notificationCount}, how many have an active alert in a
   * maintenance window. Renders a bell-off mark on the danger badge.
   */
  maintenanceCount?: number;
  /**
   * (optional) Whether the link opens in a new tab.
   */
  isExternal?: boolean;
}

/**
 * A named sub-group of items nested inside a secondary menu section.
 * Renders as an indented label above its own list of items — one extra level
 * of hierarchy below a section (used e.g. for user-defined "Starred" groups).
 */
export interface SecondaryMenuSubGroup {
  /**
   * The unique identifier of the sub-group.
   */
  id: string;
  /**
   * The label to display for the sub-group.
   */
  label: string;
  /**
   * The items contained in the sub-group.
   */
  items: SecondaryMenuItem[];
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
   * The items contained in the secondary menu section. When `subGroups` are
   * present these render first (ungrouped), above the sub-groups.
   */
  items: SecondaryMenuItem[];
  /**
   * (optional) The label to display for the secondary menu section.
   */
  label?: string;
  /**
   * (optional) Named sub-groups rendered below the section's flat items. This is
   * the one extra level of nesting the panel supports; sub-groups do not nest
   * further.
   */
  subGroups?: SecondaryMenuSubGroup[];
  /**
   * (optional) Draw the horizontal rule under this section. Defaults to true.
   */
  divider?: boolean;
  /**
   * (optional) Page the items behind "Show more". For dynamic lists; static navigation shows all links.
   */
  isPaginated?: boolean;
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
