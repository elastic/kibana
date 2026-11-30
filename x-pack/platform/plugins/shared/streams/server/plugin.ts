/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { DEFAULT_APP_CATEGORIES, SPACES_EXTENSION_ID } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { OBSERVABILITY_STREAMS_ENABLE_WIRED_STREAM_VIEWS } from '@kbn/management-settings-ids';
import { registerRoutes } from '@kbn/server-route-repository';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { RulesClient, RulesClientCreateOptions } from '@kbn/alerting-plugin/server';
import { ROOT_STREAM_NAMES, Streams } from '@kbn/streams-schema';
import { isNotFoundError } from '@kbn/es-errors';
import type { Subscription } from 'rxjs';
import type { StreamsClient } from './lib/streams/client';
import type { StreamsConfig } from '../common/config';
import {
  STREAMS_API_PRIVILEGES,
  STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE,
  STREAMS_FEATURE_ID,
  STREAMS_SETTINGS_DOCUMENT_ID,
  STREAMS_TIERED_FEATURES,
  STREAMS_UI_PRIVILEGES,
  STREAMS_UI_METADATA_SAVED_OBJECT_TYPE,
  STREAMS_V2_API_PRIVILEGES,
  STREAMS_V2_FEATURE_ID,
  STREAMS_V2_UI_PRIVILEGES,
} from '../common/constants';
import { registerFeatureFlags } from './feature_flags';
import { ContentService } from './lib/content/content_service';
import { AttachmentService } from './lib/streams/attachments/attachment_service';
import { StreamsService } from './lib/streams/service';
import { UnitStatsService } from './lib/unit_stats/service';
import { EbtTelemetryService, StatsTelemetryService } from './lib/telemetry';
import { streamsRouteRepository } from './routes';
import type { GetScopedClients, RouteHandlerScopedClients } from './routes/types';
import type {
  StreamsPluginSetupDependencies,
  StreamsPluginStartDependencies,
  StreamsServer,
} from './types';
import { createStreamsGlobalSearchResultProvider } from './lib/streams/create_streams_global_search_result_provider';
import { backfillWiredStreamViews } from './lib/streams/esql_views/backfill_wired_stream_views';
import { ProcessorSuggestionsService } from './lib/streams/ingest_pipelines/processor_suggestions_service';
import { getDefaultRootFields } from './lib/streams/root_stream_definition';
import { registerStreamsAgentBuilder } from './agent_builder/register';
import { PatternExtractionService } from './lib/pattern_extraction/pattern_extraction_service';
import { registerFieldsMetadataExtractors } from './register_fields_metadata_extractors';
import { createStreamsSettingsStorageClient } from './lib/streams/storage/streams_settings_storage_client';
import { registerSuggestionsInferenceFeatures } from './register_suggestions_inference_features';
import type { AttachmentClient } from './lib/streams/attachments/attachment_client';
import { registerStreamsSavedObjects } from './lib/saved_objects/register_saved_objects';
import { createConfigDistributorClient } from './lib/unit_config/config_distributor_client';
import { createComponentCatalogueService } from './lib/component_catalogue/component_catalogue_service';
import { createEncryptionKeyStore } from './lib/unit_config/encryption_key_store';
import { createCredentialPreparer } from './lib/unit_config/seal_credentials';
import type { UnitConfigHooks } from './lib/unit_config/types';
import { createRemoteDestinationProbe } from './lib/unit_config/remote_destination_probe';
import {
  registerRepublishUnitsTask,
  removeRepublishUnitsTask,
  scheduleRepublishUnitsTask,
} from './lib/unit_config/republish_units_task';
import { StreamsUnitService } from './lib/saved_objects/streams_unit_service';
import {
  registerDraftApiKeysCleanupTask,
  scheduleDraftApiKeysCleanupTask,
} from './lib/unit_config/draft_api_keys_task';

const STREAMS_MANAGED_WORKFLOW_OWNER = 'streams';
const STREAMS_ALLOWED_PROJECT_TYPES = ['observability', 'security'];

export interface StreamsPluginSetup {
  getAttachmentClient(params: {
    request: KibanaRequest;
    rulesClientOptions?: RulesClientCreateOptions;
  }): Promise<AttachmentClient>;
  getStreamsClient(params: {
    request: KibanaRequest;
    rulesClientOptions?: RulesClientCreateOptions;
  }): Promise<StreamsClient>;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface StreamsPluginStart {}

export class StreamsPlugin implements Plugin<
  StreamsPluginSetup,
  StreamsPluginStart,
  StreamsPluginSetupDependencies,
  StreamsPluginStartDependencies
> {
  public config: StreamsConfig;
  public logger: Logger;
  public server?: StreamsServer;
  private isDev: boolean;
  private ebtTelemetryService = new EbtTelemetryService();
  private statsTelemetryService = new StatsTelemetryService();
  private processorSuggestionsService: ProcessorSuggestionsService;
  private patternExtractionService?: PatternExtractionService;
  private republishUnitsEnabled = false;
  private readonly republishLogger: Logger;
  private readonly stopController = new AbortController();
  private attachmentService?: AttachmentService;
  private streamsService?: StreamsService;
  private streamsGetScopedClients?: GetScopedClients;
  private subscriptions: Subscription[] = [];
  private canEncrypt = false;
  private readonly isServerless: boolean;

  constructor(context: PluginInitializerContext<StreamsConfig>) {
    this.isDev = context.env.mode.dev;
    this.config = context.config.get();
    this.logger = context.logger.get();
    this.republishLogger = this.logger.get('republish-units');
    this.processorSuggestionsService = new ProcessorSuggestionsService();
    this.isServerless = context.env.packageInfo.buildFlavor === 'serverless';
  }

  public setup(
    core: CoreSetup<StreamsPluginStartDependencies>,
    plugins: StreamsPluginSetupDependencies
  ): StreamsPluginSetup {
    this.server = {
      config: this.config,
      logger: this.logger,
      workflowsManagement: plugins.workflowsManagement,
    } as StreamsServer;

    this.patternExtractionService = new PatternExtractionService(
      this.config.workers.patternExtraction,
      this.logger.get('patternExtraction')
    );

    registerStreamsSavedObjects(core.savedObjects, {
      isStreamsCanvasEnabled: this.config.canvas.enabled,
      encryptedSavedObjects: plugins.encryptedSavedObjects,
    });
    this.canEncrypt = plugins.encryptedSavedObjects.canEncrypt;

    this.ebtTelemetryService.setup(core.analytics);
    this.statsTelemetryService.setup(
      core,
      this.logger.get('streams-stats-telemetry'),
      plugins.usageCollection
    );

    registerSuggestionsInferenceFeatures(
      plugins.searchInferenceEndpoints,
      this.logger.get('inference-features')
    );

    const attachmentService = new AttachmentService(core, this.logger);
    this.attachmentService = attachmentService;
    const streamsService = new StreamsService(core, this.logger, this.isDev);
    this.streamsService = streamsService;
    const unitStatsService = new UnitStatsService(this.logger);
    const contentService = new ContentService(core, this.logger);

    this.streamsGetScopedClients = async ({
      request,
      rulesClientOptions,
    }: {
      request: KibanaRequest;
      rulesClientOptions?: RulesClientCreateOptions;
    }): Promise<RouteHandlerScopedClients> => {
      const [coreStart, pluginsStart] = await core.getStartServices();

      const scopedSoClient = coreStart.savedObjects.getScopedClient(request);
      // Units are cluster-wide: routes authorize with the V2 feature privilege, so their
      // saved objects skip space-scoped saved object authorization.
      const unitSoClient = coreStart.savedObjects.getUnsafeInternalClient({
        includedHiddenTypes: this.config.canvas.enabled
          ? [STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE, STREAMS_UI_METADATA_SAVED_OBJECT_TYPE]
          : [],
        excludedExtensions: [SPACES_EXTENSION_ID],
      });
      const encryptedSavedObjectsClient = pluginsStart.encryptedSavedObjects.getClient({
        includedHiddenTypes: this.config.canvas.enabled
          ? [STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE]
          : [],
      });
      const uiSettingsClient = coreStart.uiSettings.asScopedToClient(scopedSoClient);
      const globalUiSettingsClient = coreStart.uiSettings.globalAsScopedToClient(scopedSoClient);

      const scopedClusterClient = coreStart.elasticsearch.client.asScoped(request);
      const soClient = scopedSoClient;
      const inferenceClient = pluginsStart.inference.getClient({ request });
      const licensing = pluginsStart.licensing;
      const fieldsMetadataClient = await pluginsStart.fieldsMetadata.getClient(request);
      const [attachmentClient, contentClient] = await Promise.all([
        attachmentService.getClient({
          soClient,
          rulesClient: await pluginsStart.alerting.getRulesClientWithRequest(request),
        }),
        contentService.getClient(),
      ]);

      const license = await licensing.getLicense();
      const isSecurityEnabled = license.getFeature('security').isEnabled;

      const streamsClient = await streamsService.getClient({
        attachmentClient,
        esClient: scopedClusterClient.asCurrentUser,
        esClientAsInternalUser: coreStart.elasticsearch.client.asInternalUser,
        uiSettingsClient,
        isSecurityEnabled,
      });

      const streamsSettingsStorageClient = createStreamsSettingsStorageClient(
        coreStart.elasticsearch.client.asInternalUser,
        this.logger
      );

      return {
        scopedClusterClient,
        soClient,
        unitSoClient,
        encryptedSavedObjectsClient,
        canEncrypt: this.canEncrypt,
        invalidateApiKeysAsInternalUser: (ids) =>
          coreStart.security.authc.apiKeys.invalidateAsInternalUser({ ids }),
        attachmentClient,
        streamsClient,
        unitStatsClient: unitStatsService.getClient({
          esClient: scopedClusterClient.asCurrentUser,
        }),
        inferenceClient,
        contentClient,
        fieldsMetadataClient,
        licensing,
        uiSettingsClient,
        globalUiSettingsClient,
        streamsSettingsStorageClient,
        isSecurityEnabled,
      };
    };

    const telemetryClient = this.ebtTelemetryService.getClient();

    const serverlessProjectType = this.isServerless
      ? plugins.cloud?.serverless.projectType
      : undefined;

    const isStreamsAgentBuilderAllowed =
      !this.isServerless ||
      (!!serverlessProjectType && STREAMS_ALLOWED_PROJECT_TYPES.includes(serverlessProjectType));

    if (plugins.agentBuilder && isStreamsAgentBuilderAllowed) {
      void core
        .getStartServices()
        .then(async ([]) => {
          const { streamsGetScopedClients, server } = this;
          if (!streamsGetScopedClients || !server) return;

          await registerStreamsAgentBuilder({
            agentBuilder: plugins.agentBuilder!,
            getScopedClients: streamsGetScopedClients,
            server,
            logger: this.logger,
            telemetry: telemetryClient,
            core,
          });
        })
        .catch((err) => {
          this.logger.error(`Failed to register agent builder: ${err.message}`);
        });
    }

    plugins.workflowsExtensions?.registerManagedWorkflowOwner(STREAMS_MANAGED_WORKFLOW_OWNER);

    plugins.features.registerKibanaFeature({
      id: STREAMS_FEATURE_ID,
      name: i18n.translate('xpack.streams.featureRegistry.streamsFeatureName', {
        defaultMessage: 'Streams',
      }),
      order: 600,
      category: DEFAULT_APP_CATEGORIES.management,
      app: [STREAMS_FEATURE_ID],
      privileges: {
        all: {
          app: [STREAMS_FEATURE_ID],
          savedObject: {
            all: [],
            read: [],
          },
          api: [STREAMS_API_PRIVILEGES.read, STREAMS_API_PRIVILEGES.manage],
          ui: [STREAMS_UI_PRIVILEGES.show, STREAMS_UI_PRIVILEGES.manage],
        },
        read: {
          app: [STREAMS_FEATURE_ID],
          savedObject: {
            all: [],
            read: [],
          },
          api: [STREAMS_API_PRIVILEGES.read],
          ui: [STREAMS_UI_PRIVILEGES.show],
        },
      },
    });

    if (this.config.canvas.enabled) {
      plugins.features.registerKibanaFeature({
        id: STREAMS_V2_FEATURE_ID,
        name: i18n.translate('xpack.streams.featureRegistry.streamsV2FeatureName', {
          defaultMessage: 'Streams V2',
        }),
        order: 610,
        category: DEFAULT_APP_CATEGORIES.management,
        app: [STREAMS_FEATURE_ID],
        privileges: {
          all: {
            app: [STREAMS_FEATURE_ID],
            savedObject: {
              all: [],
              read: [],
            },
            api: [STREAMS_V2_API_PRIVILEGES.read, STREAMS_V2_API_PRIVILEGES.manage],
            ui: [STREAMS_V2_UI_PRIVILEGES.show, STREAMS_V2_UI_PRIVILEGES.manage],
          },
          read: {
            app: [STREAMS_FEATURE_ID],
            savedObject: {
              all: [],
              read: [],
            },
            api: [STREAMS_V2_API_PRIVILEGES.read],
            ui: [STREAMS_V2_UI_PRIVILEGES.show],
          },
        },
      });
    }

    registerFeatureFlags(core);
    core.pricing.registerProductFeatures(STREAMS_TIERED_FEATURES);

    const { path: encryptionKeyPath } = this.config.encryptionKey;
    const distributorClient = createConfigDistributorClient({
      config: this.config.distributor,
      logger: this.logger.get('config-distributor'),
      fallbackTargetId: plugins.cloud?.serverless.projectId,
    });
    const unitConfigHooks: UnitConfigHooks = {
      validate: distributorClient.validate,
      publish: distributorClient.publish,
      prepareCredentials: encryptionKeyPath
        ? createCredentialPreparer({
            store: createEncryptionKeyStore({ path: encryptionKeyPath }),
            resolveTargetId: distributorClient.resolveTargetId,
            logger: this.logger.get('credential-sealer'),
          })
        : undefined,
      probeRemoteDestination: createRemoteDestinationProbe(),
    };
    const componentCatalogue = createComponentCatalogueService({
      fetchComponentCatalogue: distributorClient.fetchComponentCatalogue,
      validateComponent: distributorClient.validateComponent,
      logger: this.logger.get('component-catalogue'),
    });

    if (this.config.canvas.enabled && !this.config.distributor.url) {
      this.logger.warn(
        'xpack.streams.distributor.url is not configured; unit publish and validation and the component catalogue are unavailable.'
      );
    }
    this.republishUnitsEnabled = this.config.canvas.enabled && Boolean(this.config.distributor.url);
    registerRepublishUnitsTask({
      taskManager: plugins.taskManager,
      logger: this.republishLogger,
      enabled: this.republishUnitsEnabled,
      stopSignal: this.stopController.signal,
      getRepublisher: async () => {
        const [coreStart, pluginsStart] = await core.getStartServices();
        return new StreamsUnitService({
          soClient: coreStart.savedObjects.getUnsafeInternalClient({
            includedHiddenTypes: [STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE],
            excludedExtensions: [SPACES_EXTENSION_ID],
          }),
          logger: this.republishLogger,
          validateUnit: unitConfigHooks.validate,
          publishUnit: unitConfigHooks.publish,
          prepareCredentials: unitConfigHooks.prepareCredentials,
          encryptedSavedObjectsClient: pluginsStart.encryptedSavedObjects.getClient({
            includedHiddenTypes: [STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE],
          }),
          canEncrypt: this.canEncrypt,
        });
      },
    });

    const draftApiKeysLogger = this.logger.get('draft-api-keys');
    registerDraftApiKeysCleanupTask({
      taskManager: plugins.taskManager,
      logger: draftApiKeysLogger,
      enabled: this.config.canvas.enabled,
      stopSignal: this.stopController.signal,
      getUnitService: async () => {
        const [coreStart] = await core.getStartServices();
        return new StreamsUnitService({
          soClient: coreStart.savedObjects.getUnsafeInternalClient({
            includedHiddenTypes: [STREAMS_CONFIGURATION_SAVED_OBJECT_TYPE],
            excludedExtensions: [SPACES_EXTENSION_ID],
          }),
          logger: draftApiKeysLogger,
          invalidateApiKeys: (ids) =>
            coreStart.security.authc.apiKeys.invalidateAsInternalUser({ ids }),
        });
      },
    });

    const routeRegistrationOptions = {
      dependencies: {
        server: this.server,
        telemetry: telemetryClient,
        processorSuggestions: this.processorSuggestionsService,
        patternExtractionService: this.patternExtractionService,
        getScopedClients: this.streamsGetScopedClients,
        unitConfigHooks,
        componentCatalogue,
        getSpaceId: async (request: KibanaRequest) => {
          const [, pluginsStart] = await core.getStartServices();
          return pluginsStart.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
        },
      },
      core,
      logger: this.logger,
      runDevModeChecks: this.isDev,
    };

    registerRoutes({ repository: streamsRouteRepository, ...routeRegistrationOptions });

    if (plugins.globalSearch) {
      plugins.globalSearch.registerResultProvider(
        createStreamsGlobalSearchResultProvider(this.logger, async () => {
          const [, pluginsStart] = await core.getStartServices();
          const license = await pluginsStart.licensing.getLicense();
          return license.getFeature('security').isEnabled;
        })
      );
    }

    core
      .getStartServices()
      .then(async ([coreStart]) => {
        const soClient = coreStart.savedObjects.getUnsafeInternalClient();
        const startupUiSettingsClient = coreStart.uiSettings.asScopedToClient(soClient);
        const esClient = coreStart.elasticsearch.client.asInternalUser;

        if (this.config.preconfigured.enabled) {
          const streamsSettingsStorageClient = createStreamsSettingsStorageClient(
            esClient,
            this.logger
          );

          const streamsSettings = await streamsSettingsStorageClient
            .get({ id: STREAMS_SETTINGS_DOCUMENT_ID })
            .then((response) => response._source)
            .catch((error) => {
              if (isNotFoundError(error)) {
                // This is an expected error that gets thrown when the settings
                // document doesn't exist, which is the case on the initial startup.
                return;
              }
              throw error;
            });

          if (streamsSettings?.wired_streams_disabled_by_user) {
            this.logger.info('Wired streams are disabled by user, skipping preconfiguration');
          } else {
            // Since the RulesClient cannot be unscoped, we provide a stub client that
            // will throw an error if rules or queries exist in the stream definition.
            // This is a limitation of the config-based streams for now.
            const rulesClient = {
              bulkGetRules() {
                throw new Error('Not implemented');
              },
              create() {
                throw new Error('Not implemented');
              },
              update() {
                throw new Error('Not implemented');
              },
            } as unknown as RulesClient;

            const attachmentClient = await attachmentService.getClient({ soClient, rulesClient });

            // featureClient and queryClient are not needed for enableStreams()
            // and bulkUpsert() during preconfiguration, so we don't create them here.
            const streamsClient = await streamsService.getClient({
              attachmentClient,
              esClient,
              esClientAsInternalUser: esClient,
              uiSettingsClient: coreStart.uiSettings.asScopedToClient(soClient),
              isSecurityEnabled: false,
            });

            const streamDefinitions = this.config.preconfigured.stream_definitions.map(
              ({ name, ...definition }) => ({
                name,
                request: Streams.all.UpsertRequest.parse(
                  ROOT_STREAM_NAMES.includes(name)
                    ? {
                        ...definition,
                        stream: {
                          ...definition.stream,
                          ingest: {
                            ...definition.stream.ingest,
                            wired: {
                              ...definition.stream.ingest.wired,
                              fields: getDefaultRootFields(name),
                            },
                          },
                        },
                      }
                    : definition
                ),
              })
            );

            if (streamDefinitions.length > 0) {
              await streamsClient.enableStreams();

              await streamsClient.bulkUpsert(streamDefinitions);
            } else {
              await streamsClient.enableStreams({ defer: true });
            }

            this.logger.info('Streams preconfigured successfully');
          }
        }

        startupUiSettingsClient
          .get<boolean>(OBSERVABILITY_STREAMS_ENABLE_WIRED_STREAM_VIEWS)
          .then((isWiredStreamViewsEnabled) =>
            backfillWiredStreamViews({
              esClient,
              logger: this.logger,
              isWiredStreamViewsEnabled,
            })
          )
          .catch((err: Error) => {
            this.logger.error(`Failed to backfill wired stream views on startup: ${err?.message}`, {
              error: err,
            });
          });
      })
      .catch((error) => {
        this.logger.error(`Error preconfiguring streams: ${error}`);
      });

    registerFieldsMetadataExtractors({
      fieldsMetadata: plugins.fieldsMetadata,
      logger: this.logger,
    });

    return {
      getAttachmentClient: async ({ request }) => {
        const [coreStart, pluginsStart] = await core.getStartServices();
        const soClient = coreStart.savedObjects.getScopedClient(request);
        return this.attachmentService!.getClient({
          soClient,
          rulesClient: await pluginsStart.alerting.getRulesClientWithRequest(request),
        });
      },
      getStreamsClient: async ({ request, rulesClientOptions }) => {
        const [coreStart, pluginsStart] = await core.getStartServices();
        const soClient = coreStart.savedObjects.getScopedClient(request);
        const scopedClusterClient = coreStart.elasticsearch.client.asScoped(request);
        const uiSettingsClient = coreStart.uiSettings.asScopedToClient(soClient);
        const attachmentClient = await this.attachmentService!.getClient({
          soClient,
          rulesClient: await pluginsStart.alerting.getRulesClientWithRequest(request),
        });
        const license = await pluginsStart.licensing.getLicense();
        return this.streamsService!.getClient({
          attachmentClient,
          esClient: scopedClusterClient.asCurrentUser,
          esClientAsInternalUser: coreStart.elasticsearch.client.asInternalUser,
          uiSettingsClient,
          isSecurityEnabled: license.getFeature('security').isEnabled,
        });
      },
    };
  }

  public start(core: CoreStart, plugins: StreamsPluginStartDependencies): StreamsPluginStart {
    if (this.server) {
      this.server.core = core;
      this.server.isServerless = core.elasticsearch.getCapabilities().serverless;
      this.server.security = plugins.security;
      this.server.actions = plugins.actions;
      this.server.encryptedSavedObjects = plugins.encryptedSavedObjects;
      this.server.inference = plugins.inference;
      this.server.licensing = plugins.licensing;
      this.server.searchInferenceEndpoints = plugins.searchInferenceEndpoints;
      this.server.spaces = plugins.spaces;
      this.server.workflowsExtensions = plugins.workflowsExtensions;
      this.server.agentBuilder = plugins.agentBuilder;
    }

    this.processorSuggestionsService.setConsoleStart(plugins.console);

    const republishTaskDeps = { taskManager: plugins.taskManager, logger: this.republishLogger };
    if (this.republishUnitsEnabled) {
      void scheduleRepublishUnitsTask(republishTaskDeps);
    } else {
      // Assumes every node has the same config, so a disabled node never removes a task another node needs.
      void removeRepublishUnitsTask(republishTaskDeps);
    }
    void scheduleDraftApiKeysCleanupTask({
      taskManager: plugins.taskManager,
      logger: this.logger.get('draft-api-keys'),
      enabled: this.config.canvas.enabled,
    });

    return {};
  }

  public async stop() {
    this.stopController.abort();
    this.subscriptions.forEach((s) => s.unsubscribe());
    await this.patternExtractionService?.stop();
  }
}
