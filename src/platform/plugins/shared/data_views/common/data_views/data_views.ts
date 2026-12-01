/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { PublicMethodsOf } from '@kbn/utility-types';
import { castEsToKbnFieldTypeName } from '@kbn/field-types';
import type { FieldFormatsStartCommon } from '@kbn/field-formats-plugin/common';
import { FORMATS_UI_SETTINGS } from '@kbn/field-formats-plugin/common';
import { v4 as uuidv4 } from 'uuid';
import { SavedObjectNotFound } from '@kbn/kibana-utils-plugin/common';
import type { PersistenceAPI } from '../types';
import { DataViewLazy } from './data_view_lazy';
import { DEFAULT_DATA_VIEW_ID } from '../constants';
import type { AbstractDataView } from './abstract_data_views';

import type { RuntimeField, RuntimeFieldSpec, RuntimeType } from '../types';
import { DataView } from './data_view';
import type {
  OnNotification,
  OnError,
  UiSettingsCommon,
  IDataViewsApiClient,
  GetFieldsOptions,
  DataViewSpec,
  DataViewAttributes,
  FieldAttrs,
  FieldAttrsAsObject,
  FieldSpec,
  DataViewFieldMap,
  TypeMeta,
} from '../types';

import type { SavedObject } from '..';
import { META_FIELDS } from '..';
import { DataViewMissingIndices } from '../lib';
import { findByName } from '../utils';
import { DuplicateDataViewError, DataViewInsufficientAccessError } from '../errors';

const MAX_ATTEMPTS_TO_RESOLVE_CONFLICTS = 3;

const createFetchFieldErrorTitle = ({ id, title }: { id?: string; title?: string }) =>
  i18n.translate('dataViews.fetchFieldErrorTitle', {
    defaultMessage: 'Error fetching fields for data view {title} (ID: {id})',
    values: { id, title },
  });

/*
 * Attributes of the data view saved object
 * @public
 */
export type DataViewSavedObjectAttrs = Pick<
  DataViewAttributes,
  'title' | 'type' | 'typeMeta' | 'name' | 'timeFieldName'
>;

/**
 * Result from data view search - summary data.
 */
export interface DataViewListItem {
  /**
   * Saved object id (or generated id if in-memory only)
   */
  id: string;
  /**
   * Namespace ids
   */
  namespaces?: string[];
  /**
   * Data view title
   */
  title: string;
  /**
   * Data view type
   */
  type?: string;
  /**
   * Data view type meta
   */
  typeMeta?: TypeMeta;
  /**
   * Human-readable name
   */
  name?: string;
  /**
   * Time field name if applicable
   */
  timeFieldName?: string;
  /**
   * Whether the data view is managed by the application.
   */
  managed?: boolean;
}

/**
 * Data views API service dependencies
 */
interface NotFoundLike {
  name?: string;
  statusCode?: number;
  output?: { statusCode?: number };
  body?: { statusCode?: number };
}

// Saved object "not found" surfaces differently on server (Boom output) and browser (SavedObjectNotFound, no status)
const isNotFoundError = (e: unknown): boolean => {
  if (e instanceof SavedObjectNotFound) return true;
  const err = e as NotFoundLike | null;
  return [err?.statusCode, err?.output?.statusCode, err?.body?.statusCode].includes(404);
};

export interface DataViewsServiceDeps {
  /**
   * UiSettings service instance wrapped in a common interface
   */
  uiSettings: UiSettingsCommon;
  /**
   * Saved objects client interface wrapped in a common interface
   */
  savedObjectsClient: PersistenceAPI;
  /**
   * Wrapper around http call functionality so it can be used on client or server
   */
  apiClient: IDataViewsApiClient;
  /**
   * Field formats service
   */
  fieldFormats: FieldFormatsStartCommon;
  /**
   * Handler for service notifications
   */
  onNotification: OnNotification;
  /**
   * Handler for service errors
   */
  onError: OnError;
  /**
   * Redirects when there's no data view. only used on client
   */
  onRedirectNoIndexPattern?: () => void;
  /**
   * Determines whether the user can save data views
   */
  getCanSave: () => Promise<boolean>;

  scriptedFieldsEnabled: boolean;
}

/**
 * Data views API service methods
 * @public
 */
export interface DataViewsServicePublicMethods {
  /**
   * Clear the cache of data view saved objects.
   */
  clearCache: () => void;

  /**
   * Clear the cache of data view instances.
   */
  clearInstanceCache: (id?: string) => void;

  /**
   * Clear the cache of lazy data view instances.
   */
  clearDataViewLazyCache: (id: string) => void;

  /**
   * Create data view based on the provided spec.
   * @param spec - Data view spec.
   * @param skipFetchFields - If true, do not fetch fields.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  create: (
    spec: DataViewSpec,
    skipFetchFields?: boolean,
    displayErrors?: boolean
  ) => Promise<DataView>;
  /**
   * Create and save data view based on provided spec.
   * @param spec - Data view spec.
   * @param override - If true, save over existing data view
   * @param skipFetchFields - If true, do not fetch fields.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  createAndSave: (
    spec: DataViewSpec,
    override?: boolean,
    skipFetchFields?: boolean,
    displayErrors?: boolean
  ) => Promise<DataView>;
  /**
   * Save data view
   * @param dataView - Data view  or data view lazy instance to save.
   * @param override - If true, save over existing data view
   */
  createSavedObject: (indexPattern: AbstractDataView, overwrite?: boolean) => Promise<void>;
  /**
   * Delete data view
   * @param indexPatternId - Id of the data view to delete.
   */
  delete: (indexPatternId: string) => Promise<void>;
  /**
   * Takes field array and field attributes and returns field map by name.
   * @param fields - Array of fieldspecs
   * @params fieldAttrs - Field attributes, map by name
   * @returns Field map by name
   */
  fieldArrayToMap: (fields: FieldSpec[], fieldAttrs?: FieldAttrsAsObject) => DataViewFieldMap;
  /**
   * Search for data views based on title
   * @param search - Search string
   * @param size - Number of results to return
   */
  find: (search: string, size?: number) => Promise<DataView[]>;
  /**
   * Find and load lazy data views by title.
   * @param search - Search string
   * @param size - Number of results to return
   */
  findLazy: (search: string, size?: number) => Promise<DataViewLazy[]>;
  /**
   * Get data view by id.
   * @param id - Id of the data view to get.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  get: (id: string, displayErrors?: boolean, refreshFields?: boolean) => Promise<DataView>;
  /**
   * Get populated data view saved object cache.
   */
  getCache: () => Promise<Array<SavedObject<DataViewSavedObjectAttrs>> | null | undefined>;
  /**
   * If user can save data view, return true.
   */
  getCanSave: () => Promise<boolean>;
  /**
   * Get default data view as data view instance.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  getDefault: (displayErrors?: boolean) => Promise<DataView | null>;
  /**
   * Get default data view id.
   */
  getDefaultId: () => Promise<string | null>;
  /**
   * Get the configured default data view; if none is configured (or it no longer exists), fall back to
   * the oldest data view. The fallback is NOT persisted, and creating a data view no longer sets the default.
   * @param {Object} options
   * @param {boolean} options.refreshFields - If true, will refresh the fields of the default data view
   * @param {boolean} [options.displayErrors=true] - If set false, API consumer is responsible for displaying and handling errors.
   */
  getDefaultDataView: (options?: {
    refreshFields?: boolean;
    displayErrors?: boolean;
  }) => Promise<DataView | null>;
  /**
   * Get fields for data view
   * @param dataView - Data view instance or spec
   * @param options - Options for getting fields
   * @returns FieldSpec array
   */
  getFieldsForIndexPattern: (
    indexPattern: DataView | DataViewSpec,
    options?: Omit<GetFieldsOptions, 'allowNoIndex' | 'pattern'>
  ) => Promise<FieldSpec[]>;
  /**
   * Get fields for index pattern string
   * @param options - options for getting fields
   */
  getFieldsForWildcard: (options: GetFieldsOptions) => Promise<FieldSpec[]>;
  /**
   * Get list of data view ids.
   * @param refresh - clear cache and fetch from server
   */
  getIds: (refresh?: boolean) => Promise<string[]>;
  /**
   * Get list of data view ids and title (and more) for each data view.
   * @param refresh - clear cache and fetch from server
   */
  getIdsWithTitle: (refresh?: boolean) => Promise<DataViewListItem[]>;
  /**
   * Get list of data view ids and title (and more) for each data view.
   * @param refresh - clear cache and fetch from server
   */
  getTitles: (refresh?: boolean) => Promise<string[]>;
  /**
   * Refresh fields for data view instance
   * @params dataView - Data view instance
   */
  refreshFields: (
    indexPattern: DataView,
    displayErrors?: boolean,
    forceRefresh?: boolean
  ) => Promise<void>;
  /**
   * Converts data view saved object to spec
   * @params savedObject - Data view saved object
   */
  savedObjectToSpec: (savedObject: SavedObject<DataViewAttributes>) => DataViewSpec;
  /**
   * Set default data view.
   * @param id - Id of the data view to set as default.
   * @param force - Overwrite if true
   */
  setDefault: (id: string | null, force?: boolean) => Promise<void>;
  /**
   * Save saved object
   * @param indexPattern - data view instance
   * @param saveAttempts - number of times to try saving
   * @oaram ignoreErrors - if true, do not throw error on failure
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  updateSavedObject: (
    indexPattern: AbstractDataView,
    saveAttempts?: number,
    ignoreErrors?: boolean,
    displayErrors?: boolean
  ) => Promise<void>;

  /**
   * Returns whether a default data view exists.
   */
  defaultDataViewExists: () => Promise<boolean>;

  getMetaFields: () => Promise<string[] | undefined>;
  getShortDotsEnable: () => Promise<boolean | undefined>;

  toDataView: (toDataView: DataViewLazy) => Promise<DataView>;

  toDataViewLazy: (dataView: DataView) => Promise<DataViewLazy>;

  getAllDataViewLazy: () => Promise<DataViewLazy[]>;

  getDataViewLazy: (id: string) => Promise<DataViewLazy>;
  getDataViewLazyFromCache: (id: string) => Promise<DataViewLazy | undefined>;

  createFromSpecLazy: (spec: DataViewSpec) => Promise<DataViewLazy>;
  createDataViewLazy: (spec: DataViewSpec) => Promise<DataViewLazy>;

  createAndSaveDataViewLazy: (spec: DataViewSpec, override?: boolean) => Promise<DataViewLazy>;

  getDefaultDataViewLazy: () => Promise<DataViewLazy | null>;
}

/**
 * Data views service, providing CRUD operations for data views.
 * @public
 */
export class DataViewsService {
  private config: UiSettingsCommon;
  private savedObjectsClient: PersistenceAPI;
  private savedObjectsCache?: Array<SavedObject<DataViewSavedObjectAttrs>> | null;
  private apiClient: IDataViewsApiClient;
  private fieldFormats: FieldFormatsStartCommon;
  /**
   * Handler for service notifications
   * @param toastInputFields notification content in toast format
   * @param key used to indicate uniqueness of the notification
   */
  private onNotification: OnNotification;
  /*
   * Handler for service errors
   * @param error notification content in toast format
   * @param key used to indicate uniqueness of the error
   */
  private onError: OnError;

  private dataViewCache: Map<string, Promise<DataView>>;
  private dataViewLazyCache: Map<string, Promise<DataViewLazy>>;

  /**
   * Can the user save data views?
   */
  public getCanSave: () => Promise<boolean>;

  public readonly scriptedFieldsEnabled: boolean;
  /**
   * DataViewsService constructor
   * @param deps Service dependencies
   */
  constructor(deps: DataViewsServiceDeps) {
    const {
      uiSettings,
      savedObjectsClient,
      apiClient,
      fieldFormats,
      onNotification,
      onError,
      getCanSave = () => Promise.resolve(false),
      scriptedFieldsEnabled,
    } = deps;
    this.apiClient = apiClient;
    this.config = uiSettings;
    this.savedObjectsClient = savedObjectsClient;
    this.fieldFormats = fieldFormats;
    this.onNotification = onNotification;
    this.onError = onError;
    this.getCanSave = getCanSave;

    this.dataViewCache = new Map();
    this.dataViewLazyCache = new Map();
    this.scriptedFieldsEnabled = scriptedFieldsEnabled;
  }

  /**
   * Refresh cache of index pattern ids and titles.
   */
  private async refreshSavedObjectsCache() {
    const so = await this.savedObjectsClient.find({
      fields: ['title', 'type', 'typeMeta', 'name', 'timeFieldName'],
      perPage: 10000,
    });
    this.savedObjectsCache = so;
  }

  /**
   * Gets list of index pattern ids.
   * @param refresh Force refresh of index pattern list
   */
  getIds = async (refresh: boolean = false) => {
    if (!this.savedObjectsCache || refresh) {
      await this.refreshSavedObjectsCache();
    }
    if (!this.savedObjectsCache) {
      return [];
    }
    return this.savedObjectsCache.map((obj) => obj?.id);
  };

  /**
   * Gets list of index pattern titles.
   * @param refresh Force refresh of index pattern list
   */
  getTitles = async (refresh: boolean = false): Promise<string[]> => {
    if (!this.savedObjectsCache || refresh) {
      await this.refreshSavedObjectsCache();
    }
    if (!this.savedObjectsCache) {
      return [];
    }
    return this.savedObjectsCache.map((obj) => obj?.attributes?.title);
  };

  /**
   * Find and load index patterns by title.
   * @param search Search string
   * @param size  Number of data views to return
   * @returns DataView[]
   */
  find = async (search: string, size: number = 10): Promise<DataView[]> => {
    const savedObjects = await this.savedObjectsClient.find({
      fields: ['title'],
      search,
      searchFields: ['title', 'name'],
      perPage: size,
    });
    const getIndexPatternPromises = savedObjects.map(async (savedObject) => {
      return await this.get(savedObject.id);
    });
    return await Promise.all(getIndexPatternPromises);
  };

  /**
   * Find and load lazy data views by title.
   * @param search Search string
   * @param size  Number of data views to return
   * @returns DataViewLazy[]
   */
  findLazy = async (search: string, size: number = 10): Promise<DataViewLazy[]> => {
    const savedObjects = await this.savedObjectsClient.find({
      fields: ['title'],
      search,
      searchFields: ['title', 'name'],
      perPage: size,
    });
    const getIndexPatternPromises = savedObjects.map(async (savedObject) => {
      return await this.getDataViewLazy(savedObject.id);
    });
    return await Promise.all(getIndexPatternPromises);
  };

  /**
   * Gets list of index pattern ids with titles.
   * @param refresh Force refresh of index pattern list
   */
  getIdsWithTitle = async (refresh: boolean = false): Promise<DataViewListItem[]> => {
    if (!this.savedObjectsCache || refresh) {
      await this.refreshSavedObjectsCache();
    }
    if (!this.savedObjectsCache) {
      return [];
    }
    return this.savedObjectsCache.map((obj) => ({
      id: obj?.id,
      namespaces: obj?.namespaces,
      title: obj?.attributes?.title,
      type: obj?.attributes?.type,
      typeMeta: obj?.attributes?.typeMeta && JSON.parse(obj?.attributes?.typeMeta),
      name: obj?.attributes?.name,
      timeFieldName: obj?.attributes?.timeFieldName,
      managed: obj?.managed,
    }));
  };

  getAllDataViewLazy = async (refresh: boolean = false) => {
    if (!this.savedObjectsCache || refresh) {
      await this.refreshSavedObjectsCache();
    }
    if (!this.savedObjectsCache) {
      return [];
    }

    return await Promise.all(
      this.savedObjectsCache.map(async (so) => (await this.getDataViewLazy(so.id)) as DataViewLazy)
    );
  };

  /**
   * Clear index pattern saved objects cache.
   */
  clearCache = () => {
    this.savedObjectsCache = null;
  };

  /**
   * Clear index pattern instance cache
   */
  clearInstanceCache = (id?: string) => {
    if (id) {
      this.dataViewLazyCache.delete(id);
      this.dataViewCache.delete(id);
    } else {
      this.dataViewLazyCache.clear();
      this.dataViewCache.clear();
    }
  };

  /**
   * Clear instance in data view lazy cache
   */
  clearDataViewLazyCache = (id: string) => {
    this.dataViewLazyCache.delete(id);
  };

  /**
   * Get cache, contains data view saved objects.
   */

  getCache = async () => {
    if (!this.savedObjectsCache) {
      await this.refreshSavedObjectsCache();
    }
    return this.savedObjectsCache;
  };

  /**
   * Get the configured default index pattern, or null when it's unset
   * or points to a data view which no longer exists.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */
  getDefault = async (displayErrors: boolean = true) => {
    const defaultIndexPatternId = await this.getDefaultId();
    if (defaultIndexPatternId) {
      try {
        return await this.get(defaultIndexPatternId, displayErrors);
      } catch (e) {
        // The setting may point to a data view which no longer exists,
        // which is not repaired automatically anymore, so a stale default
        // is treated like no default being configured. Other errors propagate.
        if (isNotFoundError(e)) return null;
        throw e;
      }
    }
    return null;
  };

  /**
   * Get default index pattern id
   */
  getDefaultId = async (): Promise<string | null> => {
    const defaultId = await this.config.get<string | null>(DEFAULT_DATA_VIEW_ID);
    return defaultId ?? null;
  };

  /**
   * Optionally set default index pattern, unless force = true
   * @param id data view id
   * @param force set default data view even if there's an existing default
   */
  setDefault = async (id: string | null, force = false) => {
    if (force || !(await this.getDefaultId())) {
      await this.config.set(DEFAULT_DATA_VIEW_ID, id);
    }
  };

  getMetaFields = async () => await this.config.get<string[]>(META_FIELDS);

  getShortDotsEnable = async () =>
    await this.config.get<boolean>(FORMATS_UI_SETTINGS.SHORT_DOTS_ENABLE);

  /**
   * Get field list by providing { pattern }.
   * @param options options for getting field list
   * @returns FieldSpec[]
   */
  getFieldsForWildcard = async (options: GetFieldsOptions): Promise<FieldSpec[]> => {
    const metaFields = await this.getMetaFields();
    const { fields } = await this.apiClient.getFieldsForWildcard({
      ...options,
      metaFields,
    });
    return fields;
  };

  /**
   * Get field list by providing an index pattern (or spec).
   * @param options options for getting field list
   * @returns FieldSpec[]
   */
  getFieldsForIndexPattern = async (
    indexPattern: DataView | DataViewSpec,
    options?: Omit<GetFieldsOptions, 'allowNoIndex' | 'pattern'>
  ) =>
    this.getFieldsForWildcard({
      type: indexPattern.type,
      rollupIndex: indexPattern?.typeMeta?.params?.rollup_index,
      allowNoIndex: true,
      ...options,
      pattern: indexPattern.title as string,
      allowHidden:
        (indexPattern as DataViewSpec).allowHidden == null
          ? (indexPattern as DataView)?.getAllowHidden?.()
          : (indexPattern as DataViewSpec).allowHidden,
    });

  private getFieldsAndIndicesForDataView = async (
    dataView: DataView,
    forceRefresh: boolean = false
  ) => {
    const metaFields = await this.getMetaFields();
    return this.apiClient.getFieldsForWildcard({
      type: dataView.type,
      rollupIndex: dataView?.typeMeta?.params?.rollup_index,
      allowNoIndex: true,
      pattern: dataView.getIndexPattern(),
      metaFields,
      forceRefresh,
      allowHidden: dataView.getAllowHidden() || undefined,
    });
  };

  private getFieldsAndIndicesForWildcard = async (options: GetFieldsOptions) => {
    const metaFields = await this.getMetaFields();
    return this.apiClient.getFieldsForWildcard({
      pattern: options.pattern,
      metaFields,
      type: options.type,
      rollupIndex: options.rollupIndex,
      allowNoIndex: true,
      indexFilter: options.indexFilter,
      allowHidden: options.allowHidden,
      forceRefresh: options.forceRefresh,
      projectRouting: options.projectRouting,
    });
  };

  private refreshFieldsFn = async (indexPattern: DataView, forceRefresh: boolean = false) => {
    const { fields, indices, etag } = await this.getFieldsAndIndicesForDataView(
      indexPattern,
      forceRefresh
    );

    if (indexPattern.getEtag() && etag === indexPattern.getEtag()) {
      return;
    } else {
      indexPattern.setEtag(etag);
    }

    fields.forEach((field) => (field.isMapped = true));
    const scripted = this.scriptedFieldsEnabled
      ? indexPattern.getScriptedFields().map((field) => field.spec)
      : [];

    const fieldAttrs = Object.fromEntries(indexPattern.getFieldAttrs().entries());
    const fieldsWithSavedAttrs = Object.values(
      this.fieldArrayToMap([...fields, ...scripted], fieldAttrs)
    );
    const runtimeFieldsMap = this.getRuntimeFields(
      indexPattern.getRuntimeMappings() as Record<string, RuntimeFieldSpec>,
      indexPattern.getFieldAttrs()
    );
    const runtimeFieldsArray = Object.values(runtimeFieldsMap).filter(
      (runtimeField) =>
        !fieldsWithSavedAttrs.find((mappedField) => mappedField.name === runtimeField.name)
    );
    indexPattern.fields.replaceAll([...runtimeFieldsArray, ...fieldsWithSavedAttrs]);
    indexPattern.matchedIndices = indices;
  };

  /**
   * Refresh field list for a given data view.
   * @param dataView
   * @param displayErrors  - If set false, API consumer is responsible for displaying and handling errors.
   */
  refreshFields = async (
    dataView: DataView,
    displayErrors: boolean = true,
    forceRefresh: boolean = false
  ) => {
    if (!displayErrors) {
      return this.refreshFieldsFn(dataView, forceRefresh);
    }

    try {
      await this.refreshFieldsFn(dataView, forceRefresh);
    } catch (err) {
      if (err instanceof DataViewMissingIndices) {
        // not considered an error, check dataView.matchedIndices.length to be 0
      } else {
        this.onError(
          err,
          {
            title: createFetchFieldErrorTitle({
              id: dataView.id,
              title: dataView.getIndexPattern(),
            }),
          },
          dataView.getIndexPattern()
        );
      }
    }
  };

  /**
   * Refreshes a field list from a spec before an index pattern instance is created.
   * @param fields
   * @param id
   * @param title
   * @param options
   * @returns Record<string, FieldSpec>
   */
  private refreshFieldSpecMap = async (
    fields: DataViewFieldMap,
    id: string,
    title: string,
    options: GetFieldsOptions,
    fieldAttrs: FieldAttrsAsObject = {},
    displayErrors: boolean = true
  ) => {
    const fieldsAsArr = Object.values(fields);
    const scriptedFields = this.scriptedFieldsEnabled
      ? fieldsAsArr.filter((field) => field.scripted)
      : [];
    try {
      let updatedFieldList: FieldSpec[];
      const {
        fields: newFields,
        indices,
        etag,
      } = await this.getFieldsAndIndicesForWildcard(options);
      newFields.forEach((field) => (field.isMapped = true));

      // If allowNoIndex, only update field list if field caps finds fields. To support
      // beats creating index pattern and dashboard before docs
      if (!options.allowNoIndex || (newFields && newFields.length > 5)) {
        updatedFieldList = [...newFields, ...scriptedFields];
      } else {
        updatedFieldList = fieldsAsArr;
      }

      return { fields: this.fieldArrayToMap(updatedFieldList, fieldAttrs), indices, etag };
    } catch (err) {
      if (err instanceof DataViewMissingIndices) {
        // not considered an error, check dataView.matchedIndices.length to be 0
        return {};
      }
      if (!displayErrors) {
        throw err;
      }

      this.onError(
        err,
        {
          title: createFetchFieldErrorTitle({ id, title }),
        },
        title
      );
      throw err;
    }
  };

  /**
   * Converts field array to map.
   * @param fields: FieldSpec[]
   * @param fieldAttrs: FieldAttrs
   * @returns Record<string, FieldSpec>
   */
  fieldArrayToMap = (fields: FieldSpec[], fieldAttrs?: FieldAttrsAsObject) =>
    fields.reduce<DataViewFieldMap>((collector, field) => {
      collector[field.name] = {
        ...field,
        customLabel: fieldAttrs?.[field.name]?.customLabel,
        customDescription: fieldAttrs?.[field.name]?.customDescription,
        count: fieldAttrs?.[field.name]?.count,
      };
      return collector;
    }, {});

  /**
   * Converts data view saved object to data view spec.
   * @param savedObject
   * @returns DataViewSpec
   */

  savedObjectToSpec = (savedObject: SavedObject<DataViewAttributes>): DataViewSpec => {
    const {
      id,
      version,
      namespaces,
      attributes: {
        title,
        timeFieldName,
        fields,
        sourceFilters,
        fieldFormatMap,
        runtimeFieldMap,
        typeMeta,
        type,
        fieldAttrs,
        allowNoIndex,
        name,
        allowHidden,
      },
      managed,
    } = savedObject;

    const parsedSourceFilters = sourceFilters ? JSON.parse(sourceFilters) : undefined;
    const parsedTypeMeta = typeMeta ? JSON.parse(typeMeta) : undefined;
    const parsedFieldFormatMap = fieldFormatMap ? JSON.parse(fieldFormatMap) : {};
    const parsedFields: FieldSpec[] = fields ? JSON.parse(fields) : [];
    const parsedFieldAttrs: FieldAttrsAsObject = fieldAttrs ? JSON.parse(fieldAttrs) : {};
    const parsedRuntimeFieldMap: Record<string, RuntimeField> = runtimeFieldMap
      ? JSON.parse(runtimeFieldMap)
      : {};

    if (parsedFieldAttrs) {
      Object.keys(parsedFieldAttrs).forEach((fieldName) => {
        const parsedFieldAttr = parsedFieldAttrs?.[fieldName];
        // Because of https://github.com/elastic/kibana/issues/211109 bug, the persisted "count" data can be polluted and have string type.
        if (parsedFieldAttr && typeof parsedFieldAttr.count === 'string') {
          parsedFieldAttr.count = Number(parsedFieldAttr.count) || 0;
        }
      });
    }

    return {
      id,
      version,
      namespaces,
      title,
      timeFieldName,
      sourceFilters: parsedSourceFilters,
      fields: this.fieldArrayToMap(parsedFields, parsedFieldAttrs),
      typeMeta: parsedTypeMeta,
      type,
      fieldFormats: parsedFieldFormatMap,
      fieldAttrs: parsedFieldAttrs,
      allowNoIndex,
      runtimeFieldMap: parsedRuntimeFieldMap,
      name,
      allowHidden,
      managed,
    };
  };

  private getSavedObjectAndInit = async (
    id: string,
    displayErrors: boolean = true,
    refreshFields: boolean = false
  ): Promise<DataView> => {
    const savedObject = await this.savedObjectsClient.get(id);

    return this.initFromSavedObject(savedObject, displayErrors, refreshFields);
  };

  private initFromSavedObjectLoadFields = async ({
    savedObjectId,
    spec,
    displayErrors = true,
    refreshFields = false,
  }: {
    savedObjectId: string;
    spec: DataViewSpec;
    displayErrors?: boolean;
    refreshFields?: boolean;
  }) => {
    const { title, type, typeMeta, runtimeFieldMap } = spec;
    const { fields, indices, etag } = await this.refreshFieldSpecMap(
      spec.fields || {},
      savedObjectId,
      spec.title as string,
      {
        pattern: title as string,
        metaFields: await this.getMetaFields(),
        type,
        rollupIndex: typeMeta?.params?.rollup_index,
        allowNoIndex: spec.allowNoIndex,
        allowHidden: spec.allowHidden,
        forceRefresh: refreshFields,
      },
      spec.fieldAttrs,
      displayErrors
    );

    const runtimeFieldSpecs = this.getRuntimeFields(
      runtimeFieldMap,
      new Map(Object.entries(spec.fieldAttrs || {}))
    );
    // mapped fields overwrite runtime fields
    return { fields: { ...runtimeFieldSpecs, ...fields }, indices: indices || [], etag };
  };

  private initFromSavedObject = async (
    savedObject: SavedObject<DataViewAttributes>,
    displayErrors: boolean = true,
    refreshFields: boolean = false
  ): Promise<DataView> => {
    const spec = this.savedObjectToSpec(savedObject);

    let fields: Record<string, FieldSpec> = {};
    let indices: string[] = [];
    let etag: string | undefined;

    if (!displayErrors) {
      const fieldsAndIndices = await this.initFromSavedObjectLoadFields({
        savedObjectId: savedObject.id,
        spec,
        displayErrors,
        refreshFields,
      });
      fields = fieldsAndIndices.fields;
      indices = fieldsAndIndices.indices;
      etag = fieldsAndIndices.etag;
    } else {
      try {
        const fieldsAndIndices = await this.initFromSavedObjectLoadFields({
          savedObjectId: savedObject.id,
          spec,
          displayErrors,
          refreshFields,
        });
        fields = fieldsAndIndices.fields;
        indices = fieldsAndIndices.indices;
        etag = fieldsAndIndices.etag;
      } catch (err) {
        if (err instanceof DataViewMissingIndices) {
          // not considered an error, check dataView.matchedIndices.length to be 0
        } else {
          this.onError(
            err,
            {
              title: createFetchFieldErrorTitle({ id: savedObject.id, title: spec.title }),
            },
            spec.title || ''
          );
        }
      }
    }

    spec.fields = fields;
    spec.fieldFormats = savedObject.attributes.fieldFormatMap
      ? JSON.parse(savedObject.attributes.fieldFormatMap)
      : {};

    const indexPattern = await this.createFromSpec(spec, true, displayErrors);
    indexPattern.setEtag(etag);
    indexPattern.matchedIndices = indices;
    indexPattern.resetOriginalSavedObjectBody();
    return indexPattern;
  };

  private getRuntimeFields = (
    runtimeFieldMap: Record<string, RuntimeFieldSpec> | undefined = {},
    fieldAttrs: FieldAttrs | undefined = new Map()
  ) => {
    const spec: DataViewFieldMap = {};

    const addRuntimeFieldToSpecFields = (
      name: string,
      fieldType: RuntimeType,
      runtimeField: RuntimeFieldSpec,
      parentName?: string
    ) => {
      const fldAttrs = fieldAttrs.get(name) || {};
      spec[name] = {
        name,
        type: castEsToKbnFieldTypeName(fieldType),
        esTypes: [fieldType],
        runtimeField,
        aggregatable: true,
        searchable: true,
        readFromDocValues: false,
        customLabel: fldAttrs.customLabel,
        customDescription: fldAttrs.customDescription,
        count: fldAttrs.count,
      };

      if (parentName) {
        spec[name].parentName = parentName;
      }
    };

    // CREATE RUNTIME FIELDS
    for (const [name, runtimeField] of Object.entries(runtimeFieldMap || {})) {
      // For composite runtime field we add the subFields, **not** the composite
      if (runtimeField.type === 'composite') {
        Object.entries(runtimeField.fields!).forEach(([subFieldName, subField]) => {
          addRuntimeFieldToSpecFields(`${name}.${subFieldName}`, subField.type, runtimeField, name);
        });
      } else {
        addRuntimeFieldToSpecFields(name, runtimeField.type, runtimeField);
      }
    }

    return spec;
  };

  getDataViewLazy = async (id: string) => {
    const dataViewLazyFromCache = this.dataViewLazyCache.get(id);
    if (dataViewLazyFromCache) {
      return dataViewLazyFromCache;
    } else {
      const getDataViewLazyPromise = async () => {
        const savedObject = await this.savedObjectsClient.get(id);

        const spec = this.savedObjectToSpec(savedObject);

        const shortDotsEnable = await this.getShortDotsEnable();
        const metaFields = await this.getMetaFields();

        return new DataViewLazy({
          spec,
          fieldFormats: this.fieldFormats,
          shortDotsEnable,
          metaFields,
          apiClient: this.apiClient,
          scriptedFieldsEnabled: this.scriptedFieldsEnabled,
        });
      };

      const dataViewLazyPromise = getDataViewLazyPromise();

      dataViewLazyPromise.catch(() => {
        this.dataViewLazyCache.delete(id);
      });

      this.dataViewLazyCache.set(id, dataViewLazyPromise);
      return dataViewLazyPromise;
    }
  };

  getDataViewLazyFromCache = async (id: string) => {
    return this.dataViewLazyCache.get(id);
  };

  /**
   * Get an index pattern by id, cache optimized.
   * @param id
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   * @param refreshFields - If set true, will fetch fields from the index pattern
   */
  get = async (
    id: string,
    displayErrors: boolean = true,
    refreshFields = false
  ): Promise<DataView> => {
    const dataViewFromCache = this.dataViewCache.get(id)?.then(async (dataView) => {
      if (dataView && refreshFields) {
        await this.refreshFields(dataView, displayErrors);
      }
      return dataView;
    });

    let indexPatternPromise: Promise<DataView>;
    if (dataViewFromCache) {
      indexPatternPromise = dataViewFromCache;
    } else {
      indexPatternPromise = this.getSavedObjectAndInit(id, displayErrors, refreshFields);
      this.dataViewCache.set(id, indexPatternPromise);
    }

    // don't cache failed requests
    indexPatternPromise.catch(() => {
      this.dataViewCache.delete(id);
    });

    return indexPatternPromise;
  };

  /**
   * Create a new data view instance.
   * @param spec data view spec
   * @param skipFetchFields if true, will not fetch fields
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   * @returns DataView
   */
  private async createFromSpec(
    { id, name, title, ...restOfSpec }: DataViewSpec,
    skipFetchFields = false,
    displayErrors = true
  ): Promise<DataView> {
    const shortDotsEnable = await this.getShortDotsEnable();
    const metaFields = await this.getMetaFields();

    const spec = {
      id: id ?? uuidv4(),
      title,
      name: name || title,
      ...restOfSpec,
    };

    const dataView = new DataView({
      spec,
      fieldFormats: this.fieldFormats,
      shortDotsEnable,
      metaFields,
    });

    if (!skipFetchFields) {
      await this.refreshFields(dataView, displayErrors);
    }

    return dataView;
  }

  /**
   * Create data view instance.
   * @param spec data view spec
   * @param skipFetchFields if true, will not fetch fields
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   * @returns DataView
   */
  async create(
    spec: DataViewSpec,
    skipFetchFields = false,
    displayErrors = true
  ): Promise<DataView> {
    const specId = spec.id;
    const cachedDataView = specId ? this.dataViewCache.get(specId) : undefined;

    if (specId && cachedDataView) {
      const cachedDataViewPromise = (async (): Promise<DataView> => {
        let dataView: DataView;
        try {
          dataView = await cachedDataView;
        } catch {
          // Cache may hold a failed `get()` (saved object load). `create(spec)` must still be able
          // to build an ad hoc data view from `spec` for the same id.
          const created = this.createFromSpec(spec, skipFetchFields, displayErrors);
          this.dataViewCache.set(specId, created);
          return await created;
        }

        // refresh fields if they are not fetched yet
        if (!skipFetchFields && dataView.fields.length === 0) {
          await this.refreshFields(dataView, displayErrors);
          this.dataViewCache.set(specId, Promise.resolve(dataView));
        }
        return dataView;
      })();
      // update the cache with the new promise so parallel requests for the same data view will wait for the first one to complete
      this.dataViewCache.set(specId, cachedDataViewPromise);
      return cachedDataViewPromise;
    }
    // if no cached data view, create a new one
    const dataViewPromise = this.createFromSpec(spec, skipFetchFields, displayErrors);
    const dataViewId = specId ?? (await dataViewPromise).id;
    if (!dataViewId) {
      throw new Error('Unable to create data view: no id available for caching');
    }
    this.dataViewCache.set(dataViewId, dataViewPromise);
    return dataViewPromise;
  }

  /**
   * Always create a new `DataViewLazy` from spec.
   * @param spec data view spec
   * @returns DataViewLazy
   */
  public async createFromSpecLazy({
    id,
    name,
    title,
    ...restOfSpec
  }: DataViewSpec): Promise<DataViewLazy> {
    const shortDotsEnable = await this.getShortDotsEnable();
    const metaFields = await this.getMetaFields();

    const spec = {
      id: id ?? uuidv4(),
      title,
      name: name || title,
      ...restOfSpec,
    };

    return new DataViewLazy({
      spec,
      fieldFormats: this.fieldFormats,
      shortDotsEnable,
      metaFields,
      apiClient: this.apiClient,
      scriptedFieldsEnabled: this.scriptedFieldsEnabled,
    });
  }

  /**
   * Create or reuse cached `DataViewLazy` by id.
   * @param spec data view spec
   * @returns DataViewLazy
   */
  async createDataViewLazy(spec: DataViewSpec): Promise<DataViewLazy> {
    const doCreate = () => this.createFromSpecLazy(spec);

    if (spec.id) {
      const cachedDataView = this.dataViewLazyCache.get(spec.id);

      if (cachedDataView) {
        return cachedDataView;
      }

      const dataViewPromise = doCreate();

      this.dataViewLazyCache.set(spec.id, dataViewPromise);

      return dataViewPromise;
    }

    const dataView = await doCreate();
    this.dataViewLazyCache.set(dataView.id!, Promise.resolve(dataView));
    return dataView;
  }

  /**
   * Create a new data view lazy and save it right away.
   * @param spec data view spec
   * @param override Overwrite if existing index pattern exists.
   */

  async createAndSaveDataViewLazy(spec: DataViewSpec, overwrite = false) {
    const dataViewLazy = await this.createFromSpecLazy(spec);
    await this.createSavedObject(dataViewLazy, overwrite);
    return dataViewLazy;
  }

  /**
   * Create a new data view and save it right away.
   * @param spec data view spec
   * @param override Overwrite if existing index pattern exists.
   * @param skipFetchFields Whether to skip field refresh step.
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */

  async createAndSave(
    spec: DataViewSpec,
    overwrite = false,
    skipFetchFields = false,
    displayErrors = true
  ) {
    const dataView = await this.createFromSpec(spec, skipFetchFields, displayErrors);
    await this.createSavedObject(dataView, overwrite);
    return dataView;
  }

  /**
   * Save a new data view.
   * @param dataView data view instance
   * @param override Overwrite if existing index pattern exists
   */

  async createSavedObject(dataView: AbstractDataView, overwrite = false) {
    if (!(await this.getCanSave())) {
      throw new DataViewInsufficientAccessError();
    }
    const dupe = await findByName(this.savedObjectsClient, dataView.getName());

    if (dupe) {
      if (overwrite) {
        await this.delete(dupe.id);
      } else {
        throw new DuplicateDataViewError(`Duplicate data view: ${dataView.getName()}`);
      }
    }
    const body = dataView.getAsSavedObjectBody();

    const response: SavedObject<DataViewAttributes> = (await this.savedObjectsClient.create(body, {
      id: dataView.id,
      initialNamespaces: dataView.namespaces.length > 0 ? dataView.namespaces : undefined,
      overwrite,
      managed: dataView.managed,
    })) as SavedObject<DataViewAttributes>;

    if (this.savedObjectsCache) {
      this.savedObjectsCache.push(response);
    }
    dataView.version = response.version;
    dataView.namespaces = response.namespaces || [];
  }

  /**
   * Save existing data view. Will attempt to merge differences if there are conflicts.
   * @param indexPattern
   * @param saveAttempts
   * @param ignoreErrors
   * @param displayErrors - If set false, API consumer is responsible for displaying and handling errors.
   */

  async updateSavedObject(
    indexPattern: AbstractDataView,
    saveAttempts: number = 0,
    ignoreErrors: boolean = false,
    displayErrors: boolean = true
  ) {
    if (!indexPattern.id) return;
    if (!(await this.getCanSave())) {
      throw new DataViewInsufficientAccessError(indexPattern.id);
    }

    // get the list of attributes
    const body = indexPattern.getAsSavedObjectBody();
    const originalBody = indexPattern.getOriginalSavedObjectBody();

    // get changed keys
    const originalChangedKeys: string[] = [];
    Object.entries(body).forEach(([key, value]) => {
      const realKey = key as keyof typeof originalBody;
      if (value !== originalBody[realKey]) {
        originalChangedKeys.push(key);
      }
    });

    await this.savedObjectsClient
      .update(indexPattern.id, body, {
        version: indexPattern.version,
      })
      .then((response) => {
        indexPattern.id = response.id;
        indexPattern.version = response.version;
      })
      .catch(async (err) => {
        if (err?.response?.status === 409 && saveAttempts++ < MAX_ATTEMPTS_TO_RESOLVE_CONFLICTS) {
          const samePattern = await this.getDataViewLazy(indexPattern.id!);
          // What keys changed from now and what the server returned
          const updatedBody = samePattern.getAsSavedObjectBody();

          // Build a list of changed keys from the server response
          // and ensure we ignore the key if the server response
          // is the same as the original response (since that is expected
          // if we made a change in that key)

          const serverChangedKeys: string[] = [];
          Object.entries(updatedBody).forEach(([key, value]) => {
            const realKey = key as keyof typeof originalBody;
            if (value !== body[realKey] && value !== originalBody[realKey]) {
              serverChangedKeys.push(key);
            }
          });

          let unresolvedCollision = false;
          for (const originalKey of originalChangedKeys) {
            for (const serverKey of serverChangedKeys) {
              if (originalKey === serverKey) {
                unresolvedCollision = true;
                break;
              }
            }
          }

          if (unresolvedCollision) {
            if (ignoreErrors) {
              return;
            }
            const title = i18n.translate('dataViews.unableWriteLabel', {
              defaultMessage:
                'Unable to write data view! Refresh the page to get the most up to date changes for this data view.',
            });

            if (displayErrors) {
              this.onNotification(
                { title, color: 'danger' },
                `updateSavedObject:${indexPattern.getIndexPattern()}`
              );
            }
            throw err;
          }

          // Set the updated response on this object
          serverChangedKeys.forEach((key) => {
            // FIXME: this overwrites read-only properties
            (indexPattern as any)[key] = (samePattern as any)[key];
          });
          indexPattern.version = samePattern.version;

          // Clear cache
          this.dataViewCache.delete(indexPattern.id!);
          this.dataViewLazyCache.delete(indexPattern.id!);

          // Try the save again
          await this.updateSavedObject(indexPattern, saveAttempts, ignoreErrors, displayErrors);
        }
        throw err;
      });
  }

  /**
   * Deletes an index pattern from .kibana index.
   * @param indexPatternId: Id of kibana Index Pattern to delete
   */
  async delete(indexPatternId: string) {
    if (!(await this.getCanSave())) {
      throw new DataViewInsufficientAccessError(indexPatternId);
    }
    this.dataViewCache.delete(indexPatternId);
    this.dataViewLazyCache.delete(indexPatternId);
    return this.savedObjectsClient.delete(indexPatternId);
  }

  // missingId: a data view just reported as not found, which a stale list may still contain
  private async getDefaultDataViewId(missingId?: string) {
    if (!this.savedObjectsCache) {
      await this.refreshSavedObjectsCache();
    }
    // local snapshot: clearCache() may null the field while awaiting below
    const savedObjects = this.savedObjectsCache?.filter((obj) => obj.id !== missingId);
    if (!savedObjects || savedObjects.length === 0) {
      return null;
    }
    const configuredDefaultId = await this.getDefaultId();
    if (configuredDefaultId && savedObjects.some((obj) => obj.id === configuredDefaultId)) {
      return configuredDefaultId;
    }
    // On the server the saved objects client returns `created_at`, while in the browser
    // the content management client renames it to `createdAt`, so support both shapes
    // to keep the fallback consistent across environments
    const getCreatedAt = (savedObject: SavedObject<DataViewSavedObjectAttrs>) =>
      savedObject.created_at ?? (savedObject as { createdAt?: string }).createdAt;
    const sorted = [...savedObjects].sort((a, b) => {
      const createdAtDiff =
        new Date(getCreatedAt(a) || 0).getTime() - new Date(getCreatedAt(b) || 0).getTime();
      // break ties deterministically (e.g. objects imported in the same bulk request
      // can share an identical created_at timestamp)
      return createdAtDiff !== 0 ? createdAtDiff : a.id.localeCompare(b.id);
    });
    return sorted[0]?.id ?? null;
  }

  /**
   * Returns whether a default data view exists.
   */
  async defaultDataViewExists() {
    const defaultId = await this.getDefaultDataViewId();
    return Boolean(defaultId);
  }

  /**
   * Returns the default data view as a DataViewLazy.
   * If no default is configured, or it is missing, the oldest data view is returned
   * without being persisted as the default; creating a data view no longer sets the default.
   * If no data view exists returns null.
   *
   * @returns default data view lazy
   */
  async getDefaultDataViewLazy(): Promise<DataViewLazy | null> {
    const defaultId = await this.getDefaultDataViewId();

    if (defaultId) {
      return this.getDataViewLazy(defaultId);
    } else {
      return null;
    }
  }

  /**
   * Returns the default data view as an object.
   * If no default is configured, or it is missing, the oldest data view is returned
   * without being persisted as the default; creating a data view no longer sets the default.
   * If no data view exists returns null.
   *
   * @param {Object} options
   * @param {boolean} options.refreshFields - If true, will refresh the fields of the default data view
   * @param {boolean} [options.displayErrors=true] - If set false, API consumer is responsible for displaying and handling errors.
   * @returns default data view
   */
  async getDefaultDataView(
    options: {
      displayErrors?: boolean;
      refreshFields?: boolean;
    } = {}
  ): Promise<DataView | null> {
    const { displayErrors = true, refreshFields } = options;
    // A single get for the configured default, so a fresh service, e.g. per server request,
    // doesn't list every data view. Once the list is loaded it must contain the ID; with no list,
    // a cached instance may be stale (deleted elsewhere), so both cases defer to the list below.
    const configuredDefaultId = await this.getDefaultId();
    const savedObjects = this.savedObjectsCache;
    const tryConfigured =
      configuredDefaultId !== null &&
      (savedObjects
        ? savedObjects.some((obj) => obj.id === configuredDefaultId)
        : !this.dataViewCache.has(configuredDefaultId));
    let missingId: string | undefined;
    if (configuredDefaultId && tryConfigured) {
      try {
        return await this.get(configuredDefaultId, displayErrors, refreshFields);
      } catch (e) {
        if (!isNotFoundError(e)) throw e;
        missingId = configuredDefaultId;
      }
    }
    const defaultId = await this.getDefaultDataViewId(missingId);

    if (defaultId) {
      return this.get(defaultId, displayErrors, refreshFields);
    } else {
      return null;
    }
  }

  // unsaved DataViewLazy changes will not be reflected in the returned DataView
  async toDataView(dataViewLazy: DataViewLazy) {
    // if persisted
    if (dataViewLazy.id && dataViewLazy.isPersisted()) {
      return this.get(dataViewLazy.id);
    }

    // if not persisted
    const shortDotsEnable = await this.getShortDotsEnable();
    const metaFields = await this.getMetaFields();

    const dataView = new DataView({
      spec: await dataViewLazy.toSpec(),
      fieldFormats: this.fieldFormats,
      shortDotsEnable,
      metaFields,
    });

    // necessary to load fields
    await this.refreshFields(dataView, false);

    return dataView;
  }

  // unsaved DataView changes will not be reflected in the returned DataViewLazy
  async toDataViewLazy(dataView: DataView) {
    // if persisted
    if (dataView.id && dataView.isPersisted()) {
      const dataViewLazy = await this.getDataViewLazy(dataView.id);
      return dataViewLazy!;
    }

    // if not persisted
    const shortDotsEnable = await this.getShortDotsEnable();
    const metaFields = await this.getMetaFields();

    return new DataViewLazy({
      spec: dataView.toSpec(),
      fieldFormats: this.fieldFormats,
      shortDotsEnable,
      metaFields,
      apiClient: this.apiClient,
      scriptedFieldsEnabled: this.scriptedFieldsEnabled,
    });
  }
}

/**
 * Data views service interface
 * @public
 */

export type DataViewsContract = PublicMethodsOf<DataViewsService>;
