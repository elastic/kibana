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
import { fieldHasCellActions } from '../app/actions/utils';
import { SecurityCellActionType } from '../app/actions/constants';
import type { SecurityCellAction } from '../app/actions/types';
import type { StartServices } from '../types';
import { getFieldValueEsql } from './esql';
import { sendToDiscoverCompanion } from './send_to_discover_companion';

const ADD_TO_DISCOVER = 'Add to Discover';

/**
 * POC: "Add to Discover" cell action, mirroring "Add to timeline". Adds `field: value` to the
 * query of the selected tab of the companion Discover browser tab. With no companion Discover
 * tab to add to, it starts a new investigation on that condition alone.
 */
export const createAddToDiscoverCellActionFactory = createCellActionFactory(
  ({ services }: { services: StartServices }): CellActionTemplate<SecurityCellAction> => {
    const { notifications, share, spaces } = services;
    return {
      type: SecurityCellActionType.ADD_TO_DISCOVER,
      getIconType: () => 'discoverApp',
      getDisplayName: () => ADD_TO_DISCOVER,
      getDisplayNameTooltip: () => ADD_TO_DISCOVER,

      isCompatible: async ({ data }) => {
        const field = data[0]?.field;
        return (
          data.length === 1 &&
          fieldHasCellActions(field.name) &&
          isTypeSupportedByDefaultActions(field.type as KBN_FIELD_TYPES)
        );
      },

      execute: async ({ data, metadata }) => {
        const { name, type } = data[0].field;
        const values = filterOutNullableValues(valueToArray(data[0].value));

        if (!isValueSupportedByDefaultActions(values) || values.length === 0) {
          notifications.toasts.addWarning({ title: ACTION_INCOMPATIBLE_VALUE_WARNING });
          return;
        }

        // POC: multi-value cells only add their first value
        const [value] = values;
        const negate = metadata?.negateFilters === true;

        const result = await sendToDiscoverCompanion({
          request: { type: 'addFilter', field: name, value, negate },
          getFallbackLocatorParams: async () => {
            const spaceId = (await spaces?.getActiveSpace())?.id ?? 'default';
            const label = `${name}: ${value}`;
            return {
              query: { esql: getFieldValueEsql(spaceId, name, value, negate, type) },
              timeRange: { from: 'now-30d', to: 'now' },
              tab: { id: 'new', label },
            };
          },
          share,
          notifications,
        });

        if (result.mode === 'inPlace') {
          notifications.toasts.addSuccess({
            title: `${name}: ${value} added to Discover tab "${result.tabLabel}"`,
          });
        }
      },
    };
  }
);
