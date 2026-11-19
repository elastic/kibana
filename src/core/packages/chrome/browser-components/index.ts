/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { ChromeComponentsProvider } from './src/context';
export type { ChromeComponentsDeps } from './src/context';

export { ClassicHeader } from './src/classic';
export {
  ChromeHeader,
  ChromeAppHeaderRenderer,
  InlineAppHeaderPortalTarget,
  useHasChromeAppHeaderContent,
} from './src/project';
export {
  ApplicationSecondaryNav,
  GridLayoutProjectSideNav,
} from './src/project/sidenav/grid_layout_sidenav';
export { Sidebar } from './src/sidebar';
export { SecondaryPanel, type SecondaryPanelProps } from './src/secondary';
export { HeaderBreadcrumbsBadges, HeaderTopBanner, ChromelessHeader } from './src/shared';
export { useHasInlineAppHeader, useIsSecondaryNavDocked } from './src/shared/chrome_hooks';
export {
  HeaderActionButton,
  type HeaderActionButtonProps,
} from './src/shared/header_action_button';
export { CHROME_HEADER_TEST_SUBJECTS } from './src/test_subjects';
