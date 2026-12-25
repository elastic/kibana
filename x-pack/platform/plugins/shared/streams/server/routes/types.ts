/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { InferenceClient } from '@kbn/inference-common';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository';
import type { IUiSettingsClient } from '@kbn/core/server';
import type { IFieldsMetadataClient } from '@kbn/fields-metadata-plugin/server/services/fields_metadata/types';
import type { RulesClientCreateOptions } from '@kbn/alerting-plugin/server';
import type { ContentClient } from '../lib/content/content_client';
import type { AttachmentClient } from '../lib/streams/attachments/attachment_client';
import type { StreamsClient } from '../lib/streams/client';
import type { UnitStatsClient } from '../lib/unit_stats/client';
import type { EbtTelemetryClient } from '../lib/telemetry';
import type { StreamsServer } from '../types';
import type { ProcessorSuggestionsService } from '../lib/streams/ingest_pipelines/processor_suggestions_service';
import type { IPatternExtractionService } from '../lib/pattern_extraction/pattern_extraction_service';
import type { StreamsSettingsStorageClient } from '../lib/streams/storage/streams_settings_storage_client';
import type { UnitConfigHooks } from '../lib/unit_config/types';
import type { InvalidateApiKeysAsInternalUser } from '../lib/unit_config/unit_api_keys';
import type { ComponentCatalogueService } from '../lib/component_catalogue/component_catalogue_service';
import type { PreviewServiceClient } from '../lib/unit_preview/preview_service_client';
import type { ResolveTargetId } from '../lib/unit_config/distributor_target_id';

export type GetScopedClients = (params: {
  request: KibanaRequest;
  rulesClientOptions?: RulesClientCreateOptions;
}) => Promise<RouteHandlerScopedClients>;

export interface RouteHandlerScopedClients {
  scopedClusterClient: IScopedClusterClient;
  soClient: SavedObjectsClientContract;
  /** Internal client for the cluster-wide unit saved objects. Callers must authorize first. */
  unitSoClient: SavedObjectsClientContract;
  encryptedSavedObjectsClient: EncryptedSavedObjectsClient;
  canEncrypt: boolean;
  invalidateApiKeysAsInternalUser: InvalidateApiKeysAsInternalUser;
  attachmentClient: AttachmentClient;
  streamsClient: StreamsClient;
  unitStatsClient: UnitStatsClient;
  inferenceClient: InferenceClient;
  contentClient: ContentClient;
  licensing: LicensingPluginStart;
  uiSettingsClient: IUiSettingsClient;
  globalUiSettingsClient: IUiSettingsClient;
  fieldsMetadataClient: IFieldsMetadataClient;
  streamsSettingsStorageClient: StreamsSettingsStorageClient;
  isSecurityEnabled: boolean;
}

export interface RouteDependencies {
  server: StreamsServer;
  telemetry: EbtTelemetryClient;
  getScopedClients: GetScopedClients;
  processorSuggestions: ProcessorSuggestionsService;
  patternExtractionService: IPatternExtractionService;
  getSpaceId: (request: KibanaRequest) => Promise<string>;
  unitConfigHooks: UnitConfigHooks;
  componentCatalogue: ComponentCatalogueService;
  unitPreview: PreviewServiceClient;
  resolveTargetId: ResolveTargetId;
}

export type StreamsRouteHandlerResources = RouteDependencies & DefaultRouteHandlerResources;
