/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createRef, useEffect, useMemo, useState, type RefObject } from 'react';
import { sortBy } from 'lodash';
import { i18n } from '@kbn/i18n';
import type {
  CellActionCompatibilityContext,
  CellActionExecutionContext,
  CellActionFieldValue,
} from '@kbn/cell-actions';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { DataViewField } from '@kbn/data-views-plugin/public';
import type { DataGridCellAction } from '@kbn/discover-data-grid';
import type { UiActionsStart, Action } from '@kbn/ui-actions-plugin/public';
import type { ToastsStart } from '@kbn/core/public';

interface TriggerOptions {
  fields: Array<DataViewField | undefined>;
  triggerId?: string;
  metadata: CellActionCompatibilityContext['metadata'];
  uiActions?: UiActionsStart;
  toastNotifications: ToastsStart;
}

const createColumnActions = (
  context: CellActionCompatibilityContext,
  actions: Action[],
  toastNotifications: ToastsStart
) => {
  const ordered = sortBy(actions, ['order', 'id']);
  // Anchor actions to our own rendered value, even when focus moves to the grid toolbar.
  const refs = new WeakMap<DataTableRecord, RefObject<HTMLSpanElement>>();
  const getCellRef = (row: DataTableRecord) => {
    let ref = refs.get(row);
    if (!ref) {
      ref = createRef<HTMLSpanElement>();
      refs.set(row, ref);
    }
    return ref;
  };
  const getActions = (row: DataTableRecord, value: CellActionFieldValue): DataGridCellAction[] => {
    const execution: CellActionExecutionContext = {
      ...context,
      data: [{ field: context.data[0].field, value }],
      nodeRef: getCellRef(row),
    };
    return ordered.map((action) => ({
      id: `trigger:${action.id}`,
      label: action.getDisplayName(execution),
      icon: action.getIconType(execution) ?? 'bolt',
      'data-test-subj': `dataGridColumnCellAction-${action.id}`,
      onExecute: async () => {
        try {
          await action.execute(execution);
        } catch (error) {
          toastNotifications.addError(error, {
            title: i18n.translate('unifiedDataTable.grid.cellActionFailed', {
              defaultMessage: 'Could not run cell action',
            }),
          });
        }
      },
    }));
  };

  return { getCellRef, getActions };
};

/** Load compatibility once per column and supply the actual value only for the active cell. */
export const useTriggerActions = ({
  fields,
  triggerId,
  metadata,
  uiActions,
  toastNotifications,
}: TriggerOptions) => {
  const request = useMemo(() => {
    if (!triggerId || !uiActions) {
      return;
    }
    return () =>
      Promise.all(
        fields.map(async (field) => {
          if (!field) {
            return;
          }
          const context: CellActionCompatibilityContext = {
            data: [{ field: field.toSpec() }],
            trigger: { id: triggerId },
            metadata,
          };
          const actions = await uiActions.getTriggerCompatibleActions(triggerId, context);
          return actions.length
            ? createColumnActions(context, actions, toastNotifications)
            : undefined;
        })
      );
  }, [fields, triggerId, metadata, uiActions, toastNotifications]);

  const [loaded, setLoaded] = useState<{
    request: typeof request;
    columns: Array<ReturnType<typeof createColumnActions> | undefined>;
  }>();
  useEffect(() => {
    if (!request) {
      return;
    }
    let active = true;
    request().then(
      (columns) => {
        if (active) {
          setLoaded({ request, columns });
        }
      },
      (error) => {
        if (active) {
          toastNotifications.addError(error, {
            title: i18n.translate('unifiedDataTable.grid.loadCellActionsFailed', {
              defaultMessage: 'Could not load cell actions',
            }),
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [request, toastNotifications]);

  // A new trigger, metadata or column order invalidates the previous result immediately.
  return loaded && loaded.request === request ? loaded.columns : undefined;
};
