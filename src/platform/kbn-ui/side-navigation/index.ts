/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { Navigation, type NavigationProps } from './src/components/navigation';
export {
  SecondaryNavigation,
  SecondaryNavigationFrame,
  type SecondaryNavigationProps,
  type SecondaryNavigationFrameProps,
  type SecondaryNavigationVariant,
} from './src/components/secondary_navigation';
export { useNavigation } from './src/hooks/use_navigation';
export { getActiveItems } from './src/utils/get_initial_active_items';
export {
  COLLAPSED_WIDTH,
  EXPANDED_WIDTH,
  SECONDARY_MENU_DOCK_MIN_PANEL_WIDTH,
  SIDE_PANEL_WIDTH,
} from './src/hooks/use_layout_width';
export type {
  BadgeType,
  MenuItem,
  NavigationStructure,
  SecondaryMenuItem,
  SecondaryMenuSection,
} from './types';
