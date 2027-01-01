/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// =============================================================================
// Types
// =============================================================================

export type DataColumnType = 'name' | 'updatedAt' | 'type' | 'starred' | 'createdBy';
export type ColumnType = DataColumnType | 'actions';

export interface ActiveColumn {
  instanceId: string;
  type: ColumnType;
  props: Record<string, unknown>;
  /** Child actions — only used when `type` is `'actions'`. */
  actions: ActiveAction[];
}

export type ActionType = 'edit' | 'delete' | 'contentEditor' | 'export';

export interface ActiveAction {
  instanceId: string;
  type: ActionType;
}

export interface PlaygroundState {
  provider: {
    entity: string;
    entityPlural: string;
    isReadOnly: boolean;
  };
  features: {
    sorting: boolean;
    pagination: boolean;
    search: boolean;
    starred: boolean;
    tags: boolean;
    userProfiles: boolean;
    initialPageSize: number;
  };
  item: {
    getHref: boolean;
  };
  table: {
    columns: ActiveColumn[];
    compressed: boolean;
  };
  data: {
    totalItems: number;
    hasItems: boolean;
    isLoading: boolean;
  };
}

// =============================================================================
// Column definitions registry
// =============================================================================

export interface ColumnDefinition {
  type: ColumnType;
  label: string;
  defaultProps: Record<string, unknown>;
  configurableProps: PropDefinition[];
}

export interface PropDefinition {
  name: string;
  label: string;
  type: 'boolean' | 'string' | 'select';
  options?: string[];
  defaultValue: unknown;
}

export const COLUMN_DEFINITIONS: ColumnDefinition[] = [
  {
    type: 'name',
    label: 'Column.Name',
    defaultProps: { showDescription: true, showTags: true, showStarred: false },
    configurableProps: [
      { name: 'showDescription', label: 'showDescription', type: 'boolean', defaultValue: true },
      { name: 'showTags', label: 'showTags', type: 'boolean', defaultValue: true },
      { name: 'showStarred', label: 'showStarred', type: 'boolean', defaultValue: false },
      { name: 'width', label: 'width (override)', type: 'string', defaultValue: '' },
      { name: 'columnTitle', label: 'columnTitle', type: 'string', defaultValue: '' },
    ],
  },
  {
    type: 'updatedAt',
    label: 'Column.UpdatedAt',
    defaultProps: {},
    configurableProps: [
      { name: 'width', label: 'width (override)', type: 'string', defaultValue: '' },
      { name: 'columnTitle', label: 'columnTitle', type: 'string', defaultValue: '' },
    ],
  },
  {
    type: 'type',
    label: 'Column (Type)',
    defaultProps: {},
    configurableProps: [
      { name: 'width', label: 'width', type: 'string', defaultValue: '' },
      { name: 'columnTitle', label: 'columnTitle', type: 'string', defaultValue: '' },
    ],
  },
  {
    type: 'starred',
    label: 'Column.Starred',
    defaultProps: {},
    configurableProps: [
      { name: 'width', label: 'width (override)', type: 'string', defaultValue: '' },
    ],
  },
  {
    type: 'createdBy',
    label: 'Column.CreatedBy',
    defaultProps: {},
    configurableProps: [
      { name: 'width', label: 'width (override)', type: 'string', defaultValue: '' },
      { name: 'columnTitle', label: 'columnTitle', type: 'string', defaultValue: '' },
    ],
  },
  {
    type: 'actions',
    label: 'Column.Actions',
    defaultProps: {},
    configurableProps: [
      { name: 'width', label: 'width (override)', type: 'string', defaultValue: '' },
      { name: 'columnTitle', label: 'columnTitle', type: 'string', defaultValue: '' },
    ],
  },
];

export const ACTION_DEFINITIONS: { type: ActionType; label: string }[] = [
  { type: 'edit', label: 'Action.Edit' },
  { type: 'contentEditor', label: 'Action.ContentEditor' },
  { type: 'delete', label: 'Action.Delete' },
  { type: 'export', label: 'Action (Export)' },
];

// =============================================================================
// Actions
// =============================================================================

type PlaygroundAction =
  | { type: 'ADD_COLUMN'; columnType: DataColumnType }
  | { type: 'REMOVE_COLUMN'; instanceId: string }
  | { type: 'REORDER_COLUMNS'; columns: ActiveColumn[] }
  | { type: 'UPDATE_COLUMN_PROPS'; instanceId: string; props: Record<string, unknown> }
  | { type: 'SET_PROVIDER_PROP'; key: keyof PlaygroundState['provider']; value: string | boolean }
  | {
      type: 'SET_FEATURE';
      key: keyof PlaygroundState['features'];
      value: boolean | number;
    }
  | { type: 'SET_DATA_PROP'; key: keyof PlaygroundState['data']; value: boolean | number }
  | { type: 'SET_ITEM_HREF'; value: boolean }
  | { type: 'ADD_ACTION'; actionType: ActionType }
  | { type: 'REMOVE_ACTION'; instanceId: string }
  | { type: 'REORDER_ACTIONS'; actions: ActiveAction[] };

// =============================================================================
// Helpers
// =============================================================================

let nextId = 0;
const generateId = (prefix: string) => `${prefix}-${++nextId}`;

const COLUMN_REQUIRED_FEATURES: Partial<Record<ColumnType, 'starred' | 'userProfiles'>> = {
  starred: 'starred',
  createdBy: 'userProfiles',
};

const NAME_FEATURE_PROPS: Partial<Record<keyof PlaygroundState['features'], string>> = {
  starred: 'showStarred',
  tags: 'showTags',
};

const DEFAULT_DATA_COLUMNS: ActiveColumn[] = [
  { instanceId: 'col-default-name', type: 'name', props: { showTags: true }, actions: [] },
  { instanceId: 'col-default-updatedAt', type: 'updatedAt', props: {}, actions: [] },
];

// =============================================================================
// Initial state
// =============================================================================

export const INITIAL_STATE: PlaygroundState = {
  provider: {
    entity: 'dashboard',
    entityPlural: 'dashboards',
    isReadOnly: false,
  },
  features: {
    sorting: true,
    pagination: true,
    search: true,
    starred: false,
    tags: true,
    userProfiles: true,
    initialPageSize: 10,
  },
  item: {
    getHref: true,
  },
  table: {
    columns: DEFAULT_DATA_COLUMNS,
    compressed: false,
  },
  data: {
    totalItems: 50,
    hasItems: true,
    isLoading: false,
  },
};

// =============================================================================
// Reducer
// =============================================================================

export const playgroundReducer = (
  state: PlaygroundState,
  action: PlaygroundAction
): PlaygroundState => {
  switch (action.type) {
    case 'ADD_COLUMN': {
      const def = COLUMN_DEFINITIONS.find((d) => d.type === action.columnType);
      if (!def) {
        return state;
      }

      if (state.table.columns.some((c) => c.type === action.columnType)) {
        return state;
      }

      const { columnType } = action;
      const requiredFeature = COLUMN_REQUIRED_FEATURES[columnType];
      const newColumn: ActiveColumn = {
        instanceId: generateId(`col-${columnType}`),
        type: columnType,
        props:
          columnType === 'name'
            ? { ...def.defaultProps, showTags: state.features.tags }
            : { ...def.defaultProps },
        actions: [],
      };

      return {
        ...state,
        features: requiredFeature ? { ...state.features, [requiredFeature]: true } : state.features,
        table: { ...state.table, columns: [...state.table.columns, newColumn] },
      };
    }

    case 'REMOVE_COLUMN':
      return {
        ...state,
        table: {
          ...state.table,
          columns: state.table.columns.filter((c) => c.instanceId !== action.instanceId),
        },
      };

    case 'REORDER_COLUMNS':
      return { ...state, table: { ...state.table, columns: action.columns } };

    case 'UPDATE_COLUMN_PROPS': {
      const column = state.table.columns.find(({ instanceId }) => instanceId === action.instanceId);
      if (!column) {
        return state;
      }

      const props = { ...column.props, ...action.props };
      const features =
        column.type === 'name'
          ? {
              ...state.features,
              starred: state.features.starred || props.showStarred === true,
              tags: state.features.tags || props.showTags === true,
            }
          : state.features;

      return {
        ...state,
        features,
        table: {
          ...state.table,
          columns: state.table.columns.map((c) => (c === column ? { ...c, props } : c)),
        },
      };
    }

    case 'SET_PROVIDER_PROP':
      return { ...state, provider: { ...state.provider, [action.key]: action.value } };

    case 'SET_FEATURE': {
      const { key, value } = action;
      const features = { ...state.features, [key]: value };

      if (value !== false) {
        return { ...state, features };
      }

      const nameProp = NAME_FEATURE_PROPS[key];
      const columns = state.table.columns
        .filter(({ type }) => COLUMN_REQUIRED_FEATURES[type] !== key)
        .map((column) =>
          column.type === 'name' && nameProp && column.props[nameProp] === true
            ? { ...column, props: { ...column.props, [nameProp]: false } }
            : column
        );

      return { ...state, features, table: { ...state.table, columns } };
    }

    case 'SET_DATA_PROP':
      return { ...state, data: { ...state.data, [action.key]: action.value } };

    case 'SET_ITEM_HREF':
      return { ...state, item: { getHref: action.value } };

    case 'ADD_ACTION': {
      const actionsCol = state.table.columns.find((c) => c.type === 'actions');
      if (actionsCol?.actions.some((a) => a.type === action.actionType)) {
        return state;
      }

      const newAction: ActiveAction = {
        instanceId: generateId(`action-${action.actionType}`),
        type: action.actionType,
      };

      if (actionsCol) {
        return {
          ...state,
          table: {
            ...state.table,
            columns: state.table.columns.map((c) =>
              c.instanceId === actionsCol.instanceId
                ? { ...c, actions: [...c.actions, newAction] }
                : c
            ),
          },
        };
      }

      const actionsDef = COLUMN_DEFINITIONS.find((d) => d.type === 'actions')!;
      const newActionsColumn: ActiveColumn = {
        instanceId: generateId('col-actions'),
        type: 'actions',
        props: { ...actionsDef.defaultProps },
        actions: [newAction],
      };

      return {
        ...state,
        table: {
          ...state.table,
          columns: [...state.table.columns, newActionsColumn],
        },
      };
    }

    case 'REMOVE_ACTION': {
      const col = state.table.columns.find(
        (c) => c.type === 'actions' && c.actions.some((a) => a.instanceId === action.instanceId)
      );
      if (!col) {
        return state;
      }

      const remaining = col.actions.filter((a) => a.instanceId !== action.instanceId);

      return {
        ...state,
        table: {
          ...state.table,
          columns: remaining.length
            ? state.table.columns.map((c) =>
                c.instanceId === col.instanceId ? { ...c, actions: remaining } : c
              )
            : state.table.columns.filter((c) => c.instanceId !== col.instanceId),
        },
      };
    }

    case 'REORDER_ACTIONS': {
      const col = state.table.columns.find((c) => c.type === 'actions');
      if (!col) {
        return state;
      }

      return {
        ...state,
        table: {
          ...state.table,
          columns: state.table.columns.map((c) =>
            c.instanceId === col.instanceId ? { ...c, actions: action.actions } : c
          ),
        },
      };
    }

    default:
      return state;
  }
};

export type { PlaygroundAction };
