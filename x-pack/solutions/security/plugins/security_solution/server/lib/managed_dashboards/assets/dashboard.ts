/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectReference } from '@kbn/core/server';

import { DEFAULT_DATA_VIEW_ID } from '../../../../common/constants';
import type { ManagedAssetTemplate } from '../install_managed_assets';
import {
  SPACE_ID_PLACEHOLDER,
  getManagedTagId,
  getSecuritySolutionTagId,
} from '../install_managed_assets';

/** Resolved to the space's alerts index alias, `.alerts-security.alerts-<spaceId>`. */
export const ALERTS_INDEX_PLACEHOLDER = '<alertsIndex>';
/** Resolved to the space's `securitySolution:defaultIndex` patterns, comma-separated. */
export const EVENTS_INDEX_PLACEHOLDER = '<eventsIndexPattern>';
/** Resolved to the space's `securitySolution:defaultThreatIndex` patterns, comma-separated. */
export const THREAT_INDEX_PLACEHOLDER = '<threatIndexPattern>';

/** Id of the space's default Security data view, used by field-based controls. */
export const DEFAULT_DATA_VIEW_ID_TEMPLATE = `${DEFAULT_DATA_VIEW_ID}-${SPACE_ID_PLACEHOLDER}`;

/**
 * Stored saved object versions. Pinning `typeMigrationVersion` to the latest dashboard model
 * version keeps the importer from running legacy Lens migrations on the modern panel state.
 */
const CORE_MIGRATION_VERSION = '8.8.0';
const TYPE_MIGRATION_VERSION = '10.3.0';

interface PinnedControl {
  pinnedPanel: object;
  reference: SavedObjectReference;
}

/** An options list control pinned to the top of the dashboard, backed by a data view field. */
export const optionsListControl = ({
  id,
  title,
  fieldName,
  dataViewId,
  exclude = false,
  width = 'medium',
}: {
  id: string;
  title: string;
  fieldName: string;
  dataViewId: string;
  exclude?: boolean;
  width?: 'small' | 'medium' | 'large';
}): PinnedControl => {
  const refName = `${id}:optionsListDataView`;
  return {
    pinnedPanel: {
      type: 'options_list_control',
      width,
      grow: false,
      config: {
        values_source: 'field',
        field_name: fieldName,
        title,
        exclude,
        exists_selected: false,
        selected_options: [],
        single_select: false,
        search_technique: 'prefix',
        sort: { by: '_count', direction: 'desc' },
        use_global_filters: true,
        ignore_validations: false,
        dataViewRefName: refName,
      },
    },
    reference: { name: refName, type: 'index-pattern', id: dataViewId },
  };
};

/** Builds an `[Elastic Security]` managed dashboard, tagged "Managed" and "Security Solution". */
export const buildManagedDashboard = ({
  idPrefix,
  title,
  description,
  panels,
  controls = [],
}: {
  idPrefix: string;
  title: string;
  description: string;
  panels: readonly object[];
  controls?: ReadonlyArray<{ id: string } & PinnedControl>;
}): ManagedAssetTemplate => ({
  id: `${idPrefix}-${SPACE_ID_PLACEHOLDER}`,
  type: 'dashboard',
  managed: true,
  coreMigrationVersion: CORE_MIGRATION_VERSION,
  typeMigrationVersion: TYPE_MIGRATION_VERSION,
  references: [
    ...controls.map(({ reference }) => reference),
    { type: 'tag', id: getManagedTagId(SPACE_ID_PLACEHOLDER), name: 'tag-ref-fleet-managed' },
    {
      type: 'tag',
      id: getSecuritySolutionTagId(SPACE_ID_PLACEHOLDER),
      name: 'tag-ref-security-solution',
    },
  ],
  attributes: {
    title: `[Elastic Security] ${title}`,
    description,
    version: 1,
    timeRestore: false,
    kibanaSavedObjectMeta: {
      searchSourceJSON: JSON.stringify({ query: { query: '', language: 'kuery' }, filter: [] }),
    },
    optionsJSON: JSON.stringify({
      hidePanelTitles: false,
      hidePanelBorders: false,
      useMargins: true,
      syncColors: false,
      syncTooltips: false,
      syncCursor: true,
      autoApplyFilters: true,
    }),
    panelsJSON: JSON.stringify(panels),
    ...(controls.length > 0
      ? {
          pinned_panels: {
            panels: Object.fromEntries(
              controls.map(({ id, pinnedPanel }, order) => [id, { ...pinnedPanel, order }])
            ),
          },
        }
      : {}),
  },
});
