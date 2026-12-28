/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { UsageCollectionSetup, UsageCounter } from '@kbn/usage-collection-plugin/server';
import type { SecurityPluginSetup, SecurityPluginStart } from '@kbn/security-plugin/server';
import type { SavedObjectsManagementPluginSetup } from '@kbn/saved-objects-management-plugin/server';
import { savedObjectsTaggingFeature } from './features';
import { createTagApiBodyEntry, tagType } from './saved_objects';
import type {
  TagsHandlerContext,
  SavedObjectTaggingStart,
  CreateTagClientOptions,
  CreateTagAssignmentServiceOptions,
} from './types';
import { TagsRequestHandlerContext } from './request_handler_context';
import { registerRoutes } from './routes';
import { createTagUsageCollector } from './usage';
import { TagsClient, AssignmentService } from './services';
import { convertTagNameToId, getTagsFromReferences, replaceTagReferences } from '../common';

interface SetupDeps {
  features: FeaturesPluginSetup;
  savedObjectsManagement: SavedObjectsManagementPluginSetup;
  usageCollection?: UsageCollectionSetup;
  security?: SecurityPluginSetup;
}

interface StartDeps {
  security?: SecurityPluginStart;
}

export class SavedObjectTaggingPlugin implements Plugin<
  {},
  SavedObjectTaggingStart,
  SetupDeps,
  StartDeps
> {
  public setup(
    { savedObjects, http, getStartServices }: CoreSetup<StartDeps, SavedObjectTaggingStart>,
    { features, savedObjectsManagement, usageCollection, security }: SetupDeps
  ) {
    savedObjects.registerType(tagType);
    savedObjectsManagement.registerApiBodyEntry(tagType.name, createTagApiBodyEntry());

    const router = http.createRouter<TagsHandlerContext>();
    const apiUsageCounter: UsageCounter | undefined = usageCollection?.createUsageCounter(
      'saved_objects_tagging_api'
    );
    registerRoutes({ router, usageCounter: apiUsageCounter });

    http.registerRouteHandlerContext<TagsHandlerContext, 'tags'>(
      'tags',
      async (context, req, res) => {
        return new TagsRequestHandlerContext(req, await context.core, security);
      }
    );

    features.registerKibanaFeature(savedObjectsTaggingFeature);

    if (usageCollection) {
      const getKibanaIndices = () =>
        getStartServices()
          .then(([core]) => core.savedObjects.getAllIndices())
          .catch(() => []);
      usageCollection.registerCollector(
        createTagUsageCollector({
          usageCollection,
          getKibanaIndices,
        })
      );
    }

    return {};
  }

  public start(core: CoreStart, { security }: StartDeps): SavedObjectTaggingStart {
    return {
      createTagClient: ({ client }: CreateTagClientOptions) => {
        return new TagsClient({ client });
      },
      createInternalAssignmentService: ({ client }: CreateTagAssignmentServiceOptions) => {
        return new AssignmentService({
          client,
          authorization: security?.authz,
          typeRegistry: core.savedObjects.getTypeRegistry(),
          internal: true,
        });
      },
      convertTagNameToId,
      getTagsFromReferences,
      replaceTagReferences,
    };
  }
}
