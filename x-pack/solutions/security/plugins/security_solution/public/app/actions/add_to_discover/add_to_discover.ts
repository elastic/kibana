/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCellActionFactory, type CellActionTemplate } from '@kbn/cell-actions/actions';
import {
  isTypeSupportedByDefaultActions,
  isValueSupportedByDefaultActions,
  filterOutNullableValues,
  valueToArray,
} from '@kbn/cell-actions/actions/utils';
import { ACTION_INCOMPATIBLE_VALUE_WARNING } from '@kbn/cell-actions/src/actions/translations';
import type { KBN_FIELD_TYPES } from '@kbn/field-types';
import {
  DISCOVER_SIDEBAR_APP_ID,
  type DiscoverSidebarActions,
  type DiscoverSidebarState,
} from '@kbn/discover-plugin/public';
import { DEFAULT_ALERTS_INDEX } from '../../../../common/constants';
import { fieldHasCellActions } from '../utils';
import { SecurityCellActionType } from '../constants';
import type { StartServices } from '../../../types';
import type { SecurityCellAction } from '../types';

const ADD_TO_DISCOVER = 'Add to Discover';

/** POC: used as `FROM ...` when the sidebar has no investigation yet */
const DEFAULT_SOURCE = `${DEFAULT_ALERTS_INDEX}-*, logs-*`;

/**
 * POC: "Add to Discover" mirrors "Add to timeline": it appends `| WHERE field == value` to the query
 * of the Discover chrome sidebar (opening it if needed), instead of adding a Timeline data provider.
 */
export const createAddToDiscoverCellActionFactory = createCellActionFactory(
  ({ services }: { services: StartServices }): CellActionTemplate<SecurityCellAction> => {
    const { notifications, chrome } = services;
    return {
      type: SecurityCellActionType.ADD_TO_DISCOVER,
      getIconType: () => 'discoverApp',
      getDisplayName: () => ADD_TO_DISCOVER,
      getDisplayNameTooltip: () => ADD_TO_DISCOVER,

      isCompatible: async ({ data }) => {
        const field = data[0]?.field;
        return (
          chrome.sidebar.hasApp(DISCOVER_SIDEBAR_APP_ID) &&
          data.length === 1 &&
          fieldHasCellActions(field.name) &&
          isTypeSupportedByDefaultActions(field.type as KBN_FIELD_TYPES)
        );
      },

      execute: async ({ data }) => {
        const { name } = data[0].field;
        const values = filterOutNullableValues(valueToArray(data[0]?.value));

        if (!isValueSupportedByDefaultActions(values) || values.length === 0) {
          notifications.toasts.addWarning({ title: ACTION_INCOMPATIBLE_VALUE_WARNING });
          return;
        }

        const sidebarApp = chrome.sidebar.getApp<DiscoverSidebarState, DiscoverSidebarActions>(
          DISCOVER_SIDEBAR_APP_ID
        );
        // Multi-value fields: one condition per value, like Timeline's AND-ed data providers
        values.forEach((value) =>
          sidebarApp.actions.addCondition({
            field: name,
            value: value as string | number | boolean,
            defaultSource: DEFAULT_SOURCE,
          })
        );

        notifications.toasts.addSuccess({ title: `Added ${name}: ${values.join(', ')} to Discover` });
      },
    };
  }
);
