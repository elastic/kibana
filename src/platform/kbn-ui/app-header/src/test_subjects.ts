/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * `data-test-subj` values owned by the app header, shared between the components and test consumers
 * to prevent drift. Covers the structural slots and the static menu items the header injects
 * (documentation, feedback, add integrations); caller-provided tabs, badges, and `menu` items are not.
 */
export const APP_HEADER_TEST_SUBJECTS = {
  root: 'appHeader',
  title: 'appHeaderTitle',
  titleInput: 'appHeaderTitleInput',
  titleError: 'appHeaderTitleError',
  titleButton: 'appHeaderTitleButton',
  titleActions: 'appHeaderTitleActions',
  badge: 'appHeaderBadge',
  sharePrefix: 'appHeaderShare',
  shareButton: 'shareTopNavButton',
  favorite: 'appHeaderFavorite',
  favoriteButton: 'appHeaderFavoriteButton',
  enhance: 'appHeaderEnhance',
  description: 'appHeaderDescription',
  metadata: 'appHeaderMetadata',
  statusSummary: 'appHeaderStatusSummary',
  statusSummaryTotal: 'appHeaderStatusSummaryTotal',
  statusSummaryPopover: 'appHeaderStatusSummaryPopover',
  tabs: 'appHeaderTabs',
  badgesOverflow: 'appHeaderBadgesOverflow',
  back: 'appHeaderBack',
  skeleton: 'appHeaderSkeleton',
  menuDocumentation: 'appHeaderMenuDocumentation',
  menuFeedback: 'appHeaderMenuFeedback',
  menuAddIntegrations: 'appHeaderMenuAddIntegrations',
} as const;
