/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataSourceConfig } from '../datasource';
import type { ContentListItemConfig } from '../item';

/**
 * List identity: pass `id`, `queryKeyScope`, or both. `queryKeyScope` defaults to `${id}-listing`.
 * @see {@link https://github.com/elastic/kibana/blob/main/docs-dev/content-list/providers.md#give-the-list-an-identity | Give the list an identity}
 */
export type ContentListIdentity =
  | { id: string; queryKeyScope?: string }
  | { id?: string; queryKeyScope: string };

/**
 * User-facing labels for the content type.
 *
 * These should be i18n-translated strings for display in the UI.
 *
 * @example
 * ```ts
 * labels: {
 *   entity: i18n.translate('myPlugin.listing.entityName', { defaultMessage: 'dashboard' }),
 *   entityPlural: i18n.translate('myPlugin.listing.entityNamePlural', { defaultMessage: 'dashboards' }),
 * }
 * ```
 */
export interface ContentListLabels {
  /** Singular form of the entity name (e.g., "dashboard"). Should be i18n-translated. */
  entity: string;
  /** Plural form of the entity name (e.g., "dashboards"). Should be i18n-translated. */
  entityPlural: string;
  /** Placeholder text for the search input. Should be i18n-translated. */
  searchPlaceholder?: string;
}

/**
 * Base configuration fields shared by all content list variants.
 * @internal
 */
interface ContentListCoreConfigBase {
  /** User-facing labels for the content type. Should be i18n-translated strings. */
  labels: ContentListLabels;
  /** Optional, per-item configuration. */
  item?: ContentListItemConfig;
  /** When `true`, disables selection and editing actions. */
  isReadOnly?: boolean;
}

/**
 * Core configuration - entity metadata and base settings.
 */
export type ContentListCoreConfig = ContentListCoreConfigBase & ContentListIdentity;

/**
 * Complete configuration for a content list.
 *
 * @template T The raw item type from the datasource (defaults to `UserContentCommonSchema`).
 */
export type ContentListConfig = ContentListCoreConfig & {
  dataSource: DataSourceConfig;
};

// Re-export service types.
export type { ContentListServices } from '../services';
