/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isObject, mapValues } from 'lodash';
import { v4 as uuid } from 'uuid';
import type { ControlPanelState, ControlPanelsState } from '@kbn/control-group-renderer';
import { ESQL_CONTROL } from '@kbn/controls-constants';
import { transformControlType } from '@kbn/embeddable-plugin/common';
import { toAsCodeEsqlControl } from '@kbn/as-code-shared-transforms';
import { convertCamelCasedKeysToSnakeCase } from '@kbn/presentation-publishing';
import type { DataViewListItem, SerializedSearchSourceFields } from '@kbn/data-plugin/public';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { ESQLControlVariable, ESQLVariableType } from '@kbn/esql-types';
import { i18n } from '@kbn/i18n';
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { getNextTabNumber, type TabItem } from '@kbn/unified-tabs';
import { createAsyncThunk, miniSerializeError } from '@reduxjs/toolkit';
import type { OptionsListESQLControlState } from '@kbn/controls-schemas';
import type {
  InternalStateDependencies,
  InternalStateDispatch,
  TabActionPayload,
} from './internal_state';
import type { DiscoverInternalState, TabState } from './types';
import type { RuntimeStateManager } from './runtime_state';

// For some reason if this is not explicitly typed, TypeScript fails with the following error:
// TS7056: The inferred type of this node exceeds the maximum length the compiler will serialize. An explicit type annotation is needed.
type CreateInternalStateAsyncThunk = ReturnType<
  typeof createAsyncThunk.withTypes<{
    state: DiscoverInternalState;
    dispatch: InternalStateDispatch;
    extra: InternalStateDependencies;
  }>
>;

export const createInternalStateAsyncThunk: CreateInternalStateAsyncThunk = ((
  ...[typePrefix, payloadCreator, options]: Parameters<CreateInternalStateAsyncThunk>
) => {
  return createAsyncThunk(typePrefix, payloadCreator, {
    ...options,
    serializeError: (error) => {
      return error instanceof SavedObjectNotFound
        ? error
        : (options?.serializeError?.(error) ?? miniSerializeError(error));
    },
  });
}) as CreateInternalStateAsyncThunk;

type WithoutTabId<TPayload extends TabActionPayload> = Omit<TPayload, 'tabId'>;
type VoidIfEmpty<T> = keyof T extends never ? void : T;

export const createTabActionInjector =
  (tabId: string) =>
  <TPayload extends TabActionPayload, TReturn>(actionCreator: (params: TPayload) => TReturn) =>
  (payload: VoidIfEmpty<WithoutTabId<TPayload>>) => {
    return actionCreator({ ...(payload ?? {}), tabId } as TPayload);
  };

export type TabActionInjector = ReturnType<typeof createTabActionInjector>;

const DEFAULT_TAB_LABEL = i18n.translate('discover.defaultTabLabel', {
  defaultMessage: 'Untitled',
});

export const createTabItem = (allTabs: TabState[]): TabItem => {
  const id = uuid();
  const baseLabel = DEFAULT_TAB_LABEL;

  const nextNumber = getNextTabNumber(allTabs, baseLabel);
  const label = nextNumber ? `${baseLabel} ${nextNumber}` : baseLabel;

  return { id, label };
};

/**
 * Gets a minimal representation of the data view in a serialized
 * search source. Useful when you want e.g. the time field name
 * and don't have access to the full data view.
 */
export const getSerializedSearchSourceDataViewDetails = (
  serializedSearchSource: SerializedSearchSourceFields | undefined,
  savedDataViews: DataViewListItem[]
): Pick<DataView, 'id' | 'timeFieldName'> | undefined => {
  const dataViewIdOrSpec = serializedSearchSource?.index;

  if (!dataViewIdOrSpec) {
    return undefined;
  }

  if (isObject(dataViewIdOrSpec)) {
    return {
      id: dataViewIdOrSpec.id,
      timeFieldName: dataViewIdOrSpec.timeFieldName,
    };
  }

  const dataViewListItem = savedDataViews.find((item) => item.id === dataViewIdOrSpec);

  if (!dataViewListItem) {
    return undefined;
  }

  return {
    id: dataViewListItem.id,
    timeFieldName: dataViewListItem.timeFieldName,
  };
};

/**
 * Parses a JSON string into a ControlPanelsState object.
 * If the JSON is invalid or null, it returns an empty object.
 *
 * @param jsonString - The JSON string to parse.
 * @returns A ControlPanelsState object or an empty object if parsing fails.
 */

export const parseControlGroupJson = (
  jsonString?: string | null
): ControlPanelsState<OptionsListESQLControlState> => {
  try {
    if (!jsonString) {
      return {};
    }

    const controlGroup = JSON.parse(jsonString) as ControlPanelsState<OptionsListESQLControlState>;

    if (!isObject(controlGroup)) {
      return {};
    }

    return normalizeControlPanels(controlGroup);
  } catch (e) {
    return {};
  }
};

const normalizeControlPanel = (
  panel: ControlPanelState<OptionsListESQLControlState>
): ControlPanelState<OptionsListESQLControlState> => {
  const type = transformControlType(panel.type);

  if (type !== ESQL_CONTROL) {
    return panel;
  }

  // snake casing the whole panel keeps layout as is and drops the old camelCase keys
  const storedPanel = convertCamelCasedKeysToSnakeCase(panel);
  return { ...storedPanel, type, ...toAsCodeEsqlControl(storedPanel) };
};

/** Converts control panels from local storage, URLs or saved sessions to the current shape. */
export const normalizeControlPanels = (
  controlGroup: ControlPanelsState<OptionsListESQLControlState>
): ControlPanelsState<OptionsListESQLControlState> =>
  mapValues(controlGroup, normalizeControlPanel);

/**
 * @param panels - The control panels state, which may be null.
 * @description Extracts ESQL variables from the control panels state.
 * Each ESQL control panel is expected to have a `variableName`, `variableType`, and `selectedOptions`.
 * Returns an array of `ESQLControlVariable` objects.
 * If `panels` is null or empty, it returns an empty array.
 * @returns An array of ESQLControlVariable objects.
 */
export const extractEsqlVariables = (
  panels: ControlPanelsState<OptionsListESQLControlState> | null
): ESQLControlVariable[] => {
  if (!panels || Object.keys(panels).length === 0) {
    return [];
  }
  const variables = Object.values(panels).reduce((acc: ESQLControlVariable[], panel) => {
    if (panel.type === ESQL_CONTROL) {
      const isSingleSelect = panel.single_select ?? true;
      const selectedValues = panel.selected_options || [];

      acc.push({
        key: panel.variable_name,
        type: panel.variable_type as ESQLVariableType,
        value: isSingleSelect ? (selectedValues[0] ?? '') : selectedValues,
      });
    }
    return acc;
  }, []);

  return variables;
};

/** Starts a request once per Discover instance and returns the same promise to later callers. */
export const getMemoizedRequest = <T>(
  requests: WeakMap<RuntimeStateManager, Promise<T>>,
  runtimeStateManager: RuntimeStateManager,
  startRequest: () => Promise<T>
): Promise<T> => {
  const existingRequest = requests.get(runtimeStateManager);

  if (existingRequest) {
    return existingRequest;
  }

  const request = startRequest();
  requests.set(runtimeStateManager, request);

  return request;
};
