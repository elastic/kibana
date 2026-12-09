/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Controls are only reachable through a dashboard, so the tests reuse the dashboard fixtures
export const CONTROLS_DASHBOARD_ARCHIVE =
  'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/kibana';
export const CONTROLS_DASHBOARD_TITLE = 'control group settings test dashboard';
export const ANIMALS_DATA_VIEW_TITLE = 'animals-*';

// Serverless side nav items set aria-posinset/aria-setsize on links (appex-sharedux-owned)
export const SIDE_NAV_A11Y_EXCLUDE = '[data-test-subj="kbnChromeNav-primaryNavigation"]';

// EuiSelectable's list scrolls without being focusable once it overflows (https://github.com/elastic/eui/issues/9517)
export const DATA_VIEW_PICKER_LIST_A11Y_EXCLUDE =
  '[data-test-subj="data-view-picker-popover"] .euiSelectableList__list';
