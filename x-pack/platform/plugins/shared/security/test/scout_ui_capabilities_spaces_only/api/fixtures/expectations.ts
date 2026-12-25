/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SpaceId } from './constants';
import {
  ES_FEATURES,
  type FooCapabilities,
  type NavLinksBuilder,
} from '../../../scout_ui_capabilities_common';

const FOO_ENABLED: FooCapabilities = {
  create: true,
  edit: true,
  delete: true,
  show: true,
};
const FOO_DISABLED: FooCapabilities = {
  create: false,
  edit: false,
  delete: false,
  show: false,
};

export const FOO_EXPECTATIONS: Record<SpaceId, FooCapabilities> = {
  everything_space: FOO_ENABLED,
  nothing_space: FOO_DISABLED,
  foo_disabled_space: FOO_DISABLED,
};

export const NAV_LINKS_EXPECTATIONS: Record<
  SpaceId,
  (builder: NavLinksBuilder) => Record<string, boolean>
> = {
  everything_space: (builder) => builder.all(),
  nothing_space: (builder) => builder.only('management'),
  foo_disabled_space: (builder) => builder.except('foo'),
};

/** Whether the given catalogue entry is expected to be enabled. */
export const CATALOGUE_EXPECTATIONS: Record<SpaceId, (catalogueId: string) => boolean> = {
  everything_space: () => true,
  // Everything is disabled except the Elasticsearch features, which spaces can't disable, and
  // spaces management.
  nothing_space: (catalogueId) => catalogueId === 'spaces' || ES_FEATURES.includes(catalogueId),
  foo_disabled_space: (catalogueId) => catalogueId !== 'foo',
};
