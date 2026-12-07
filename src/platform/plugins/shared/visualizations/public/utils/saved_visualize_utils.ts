/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import _ from 'lodash';
import { asyncMap } from '@kbn/std';
import type { Reference } from '@kbn/content-management-utils';
import { SavedObjectNotFound } from '@kbn/kibana-utils-browser';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import {
  extractSearchSourceReferences,
  injectSearchSourceReferences,
  parseSearchSourceJSON,
} from '@kbn/data-plugin/public';
import type { SavedObjectsTaggingApi } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import { DATA_VIEW_SAVED_OBJECT_TYPE } from '@kbn/data-views-plugin/public';
import type { SavedObjectsFindResult } from '@kbn/core/server';
import type { VisualizationSavedObject } from '../../common/content_management';
import { saveWithConfirmation } from './saved_objects_utils';
import type { VisualizationsAppExtension } from '../vis_types/vis_type_alias_registry';
import type {
  VisSavedObject,
  SerializedVis,
  ISavedVis,
  SaveVisOptions,
  GetVisOptions,
  StartServices,
} from '../types';
import type { TypesStart, BaseVisType } from '../vis_types';
// @ts-ignore
import { updateOldState } from '../legacy/vis_update_state';
import { injectReferences, extractReferences } from './saved_visualization_references';
import { OVERWRITE_REJECTED, SAVE_DUPLICATE_REJECTED } from './saved_objects_utils/constants';
import { visualizationsClient } from '../content_management';
import type { VisualizationSavedObjectAttributes } from '../../common';
import { urlFor } from './url_utils';
import { getEmbeddable } from '../services';

export const SAVED_VIS_TYPE = 'visualization';

const getDefaults = (opts: GetVisOptions) => ({
  title: '',
  visState: !opts.type ? null : { type: opts.type },
  uiStateJSON: '{}',
  description: '',
  savedSearchId: opts.savedSearchId,
  version: 1,
});

const getVisTypeName = (attributes: VisualizationSavedObject['attributes']): string | undefined => {
  if (!attributes.visState) {
    return attributes.typeName;
  }
  try {
    return JSON.parse(String(attributes.visState)).type;
  } catch (e) {
    return attributes.typeName;
  }
};

async function mapHitSource(
  visTypes: Pick<TypesStart, 'get'>,
  { attributes, id, references, updatedAt, managed }: VisualizationSavedObject
) {
  const newAttributes: {
    id: string;
    references: Reference[];
    managed?: boolean;
    url: string;
    savedObjectType?: string;
    editor?: { editUrl?: string };
    updatedAt?: string;
    type?: BaseVisType;
    icon?: BaseVisType['icon'];
    image?: BaseVisType['image'];
    typeTitle?: BaseVisType['title'];
    error?: string;
    readOnly?: boolean;
  } = {
    id,
    references,
    url: urlFor(id),
    updatedAt,
    managed,
    ...attributes,
  };

  const typeName = getVisTypeName(attributes);
  const visType = typeName ? await visTypes.get(typeName) : undefined;
  if (!typeName || !visType) {
    newAttributes.error = 'Unknown visualization type';
    return newAttributes;
  }

  newAttributes.type = visType;
  newAttributes.savedObjectType = 'visualization';
  newAttributes.icon = newAttributes.type?.icon;
  newAttributes.image = newAttributes.type?.image;
  newAttributes.typeTitle = newAttributes.type?.title;
  newAttributes.editor = { editUrl: `/edit/${id}` };
  newAttributes.readOnly = Boolean(newAttributes.type?.disableEdit);

  return newAttributes;
}

export const convertToSerializedVis = (savedVis: VisSavedObject): SerializedVis => {
  const { id, title, description, visState, uiStateJSON, searchSourceFields } = savedVis;

  const aggs = searchSourceFields && searchSourceFields.index ? visState.aggs || [] : visState.aggs;

  return {
    id,
    title,
    type: visState.type,
    description,
    params: visState.params,
    uiState: JSON.parse(uiStateJSON || '{}'),
    data: {
      aggs,
      searchSource: searchSourceFields!,
      savedSearchId: savedVis.savedSearchId,
    },
  };
};

export const convertFromSerializedVis = (vis: SerializedVis): ISavedVis => {
  return {
    id: vis.id,
    title: vis.title,
    description: vis.description,
    visState: {
      title: vis.title,
      type: vis.type,
      aggs: vis.data.aggs,
      params: vis.params,
    },
    uiStateJSON: JSON.stringify(vis.uiState),
    searchSourceFields: vis.data.searchSource,
    savedSearchId: vis.data.savedSearchId,
  };
};

export async function findListItems(
  visTypes: Pick<TypesStart, 'get' | 'getAliases'>,
  search: string,
  size: number,
  references?: Reference[],
  referencesToExclude?: Reference[]
) {
  const visAliases = visTypes.getAliases();
  const extensions = visAliases
    .map((v) => v.appExtensions?.visualizations)
    .filter(Boolean) as VisualizationsAppExtension[];
  const extensionByType = extensions.reduce(
    (acc, m) => {
      return m!.docTypes.reduce((_acc, type) => {
        acc[type] = m;
        return acc;
      }, acc);
    },
    {} as { [visType: string]: VisualizationsAppExtension }
  );
  const legacyExtensionByVisType = new Map(
    extensions.flatMap(({ legacy }) =>
      legacy ? legacy.visTypes.map((visType) => [visType, legacy] as const) : []
    )
  );
  const searchOption = (field: string, ...defaults: string[]) =>
    _(extensions).map(field).concat(defaults).compact().flatten().uniq().value() as string[];

  const embeddableService = getEmbeddable();

  const { hits: savedObjects, total } = await embeddableService.getSavedObjects({
    type: searchOption('docTypes', 'visualization'),
    limit: size,
    ...(search.length && { search: `${search}*` }),
    ...(references?.length && {
      tags: {
        included: references?.map((r) => r.id),
        excluded: referencesToExclude?.map((r) => r.id),
      },
    }),
  });

  return {
    total,
    hits: await asyncMap(savedObjects, async (savedObject: SavedObjectsFindResult) => {
      const config = extensionByType[savedObject.type];
      const { updated_at, updated_by, created_at, created_by, ...rest } = savedObject;
      const visObject = {
        ...rest,
        updatedAt: updated_at,
        createdAt: created_at,
      } as VisualizationSavedObject;

      if (config) {
        return {
          // TODO: understand why this SO can take any shape based on type?
          // This conflicts with the type of `savedObject` value as `VisualizationSavedObject`.
          // See test case titled 'uses type-specific toListItem function, if available'
          ...config.toListItem(visObject),
          references: savedObject.references,
        };
      }

      const legacyExtension =
        savedObject.type === SAVED_VIS_TYPE
          ? legacyExtensionByVisType.get(getVisTypeName(visObject.attributes) ?? '')
          : undefined;
      const legacyListItem = legacyExtension?.toListItem(visObject);
      if (legacyListItem) {
        return { ...legacyListItem, references: savedObject.references };
      }

      return await mapHitSource(visTypes, visObject);
    }),
  };
}

export async function getSavedVisualization(
  services: StartServices & {
    search: DataPublicPluginStart['search'];
    dataViews: DataPublicPluginStart['dataViews'];
    spaces?: SpacesPluginStart;
    savedObjectsTagging?: SavedObjectsTaggingApi;
  },
  opts?: GetVisOptions | string
): Promise<VisSavedObject> {
  if (typeof opts !== 'object') {
    opts = { id: opts } as GetVisOptions;
  }
  const id = (opts.id as string) || '';
  const savedObject = {
    id,
    migrationVersion: opts.migrationVersion,
    displayName: SAVED_VIS_TYPE,
    getEsType: () => SAVED_VIS_TYPE,
    getDisplayName: () => SAVED_VIS_TYPE,
    searchSource: opts.searchSource ? services.search.searchSource.createEmpty() : undefined,
    managed: false,
  } as VisSavedObject;
  const defaultsProps = getDefaults(opts);

  if (!id) {
    Object.assign(savedObject, defaultsProps);
    return savedObject;
  }

  const {
    item: resp,
    meta: { outcome, aliasTargetId, aliasPurpose },
  } = await visualizationsClient.get(id);

  if (!resp.id) {
    throw new SavedObjectNotFound({ type: SAVED_VIS_TYPE, id: id || '' });
  }

  const attributes = _.cloneDeep(resp.attributes);

  if (attributes.visState && typeof attributes.visState === 'string') {
    attributes.visState = JSON.parse(attributes.visState);
  }

  // assign the defaults to the response
  _.defaults(attributes, defaultsProps);

  Object.assign(savedObject, attributes);
  savedObject.lastSavedTitle = savedObject.title;
  savedObject.managed = Boolean(resp.managed);

  savedObject.sharingSavedObjectProps = {
    aliasTargetId,
    outcome,
    aliasPurpose,
    errorJSON:
      outcome === 'conflict' && services.spaces
        ? JSON.stringify({
            targetType: SAVED_VIS_TYPE,
            sourceId: id,
            targetSpace: (await services.spaces.getActiveSpace()).id,
          })
        : undefined,
  };

  const meta: VisualizationSavedObjectAttributes['kibanaSavedObjectMeta'] =
    attributes.kibanaSavedObjectMeta;

  if (meta && meta.searchSourceJSON) {
    try {
      let searchSourceValues = parseSearchSourceJSON(meta.searchSourceJSON as string);

      if (opts.searchSource) {
        searchSourceValues = injectSearchSourceReferences(
          searchSourceValues as any,
          resp.references
        );
        savedObject.searchSource = await services.search.searchSource.create(searchSourceValues);
      } else {
        savedObject.searchSourceFields = searchSourceValues;
      }
    } catch (error: any) {
      throw error;
    }
  }

  if (resp.references && resp.references.length > 0) {
    injectReferences(savedObject, resp.references);
  }

  if (services.savedObjectsTagging) {
    savedObject.tags = services.savedObjectsTagging.ui.getTagIdsFromReferences(resp.references);
  }

  savedObject.visState = updateOldState(savedObject.visState);

  return savedObject;
}

export async function saveVisualization(
  savedObject: ISavedVis &
    Pick<VisSavedObject, 'displayName' | 'lastSavedTitle' | 'searchSource' | 'tags' | 'version'>,
  { confirmOverwrite = false, copyOnSave = false }: SaveVisOptions,
  services: StartServices & {
    savedObjectsTagging?: SavedObjectsTaggingApi;
  },
  baseReferences: Reference[] = []
) {
  // Save the original id in case the save fails.
  const originalId = savedObject.id;
  // Read https://github.com/elastic/kibana/issues/9056 and
  // https://github.com/elastic/kibana/issues/9012 for some background into why this copyOnSave variable
  // exists.
  // The goal is to move towards a better rename flow, but since our users have been conditioned
  // to expect a 'save as' flow during a rename, we are keeping the logic the same until a better
  // UI/UX can be worked out.
  if (copyOnSave) {
    delete savedObject.id;
  }

  const attributes = {
    visState: JSON.stringify(savedObject.visState),
    title: savedObject.title,
    uiStateJSON: savedObject.uiStateJSON,
    description: savedObject.description,
    savedSearchId: savedObject.savedSearchId,
    savedSearchRefName: savedObject.savedSearchRefName,
    version: savedObject.version ?? '1',
    kibanaSavedObjectMeta: {},
  };
  let references: Reference[] = baseReferences;

  if (savedObject.searchSource) {
    const { searchSourceJSON, references: searchSourceReferences } =
      savedObject.searchSource.serialize();
    attributes.kibanaSavedObjectMeta = { searchSourceJSON };
    references.push(...searchSourceReferences);
  }

  if (savedObject.searchSourceFields) {
    const [searchSourceFields, searchSourceReferences] = extractSearchSourceReferences(
      savedObject.searchSourceFields
    );
    const searchSourceJSON = JSON.stringify(searchSourceFields);
    attributes.kibanaSavedObjectMeta = { searchSourceJSON };
    references.push(...searchSourceReferences);
  }

  if (services.savedObjectsTagging) {
    references = services.savedObjectsTagging.ui.updateTagsReferences(
      references,
      savedObject.tags || []
    );
  }

  const extractedRefs = extractReferences({ attributes, references });

  if (!extractedRefs.references) {
    throw new Error('References not returned from extractReferences');
  }

  try {
    const resp = confirmOverwrite
      ? await saveWithConfirmation(
          attributes,
          savedObject,
          {
            references: extractedRefs.references,
          },
          services
        )
      : savedObject.id
        ? await visualizationsClient.update({
            id: savedObject.id,
            data: {
              ...(extractedRefs.attributes as VisualizationSavedObjectAttributes),
            },
            options: {
              overwrite: true,
              references: extractedRefs.references,
            },
          })
        : await visualizationsClient.create({
            data: {
              ...(extractedRefs.attributes as VisualizationSavedObjectAttributes),
            },
            options: {
              overwrite: true,
              references: extractedRefs.references,
            },
          });

    savedObject.id = resp.item.id;
    savedObject.lastSavedTitle = savedObject.title;
    return savedObject.id;
  } catch (err: any) {
    savedObject.id = originalId;
    if (err && [OVERWRITE_REJECTED, SAVE_DUPLICATE_REJECTED].includes(err.message)) {
      return '';
    }
    return Promise.reject(err);
  }
}

export const shouldShowMissedDataViewError = (error: Error): error is SavedObjectNotFound =>
  error instanceof SavedObjectNotFound && error.savedObjectType === DATA_VIEW_SAVED_OBJECT_TYPE;
