/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The page-load trigger, loaded by `plugin.ts` with `import()` once `shouldHideOverviewNavOnLoad`
// says Nightshift is set up and Overview wasn't handled for this user yet.
export { hideOverviewNavItem as hideOverviewNavOnLoad } from '../data/overview_nav/hide_overview_nav_item';
