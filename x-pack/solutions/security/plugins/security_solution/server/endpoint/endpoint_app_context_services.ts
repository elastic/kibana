/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AnalyticsServiceSetup,
  ElasticsearchClient,
  IClusterClient,
  KibanaRequest,
  LoggerFactory,
  SavedObjectsClientContract,
  SavedObjectsServiceStart,
  SecurityServiceStart,
} from '@kbn/core/server';
import type { IScopedSearchClient, PluginStart as DataPluginStart } from '@kbn/data-plugin/server';
import type {
  ExceptionListClient,
  ListPluginSetup,
  ListsServerExtensionRegistrar,
} from '@kbn/lists-plugin/server';
import type { CasesClient, CasesServerStart } from '@kbn/cases-plugin/server';
import type {
  FleetFromHostFileClientInterface,
  FleetStartContract,
  MessageSigningServiceInterface,
} from '@kbn/fleet-plugin/server';
import { FLEET_ENDPOINT_PACKAGE } from '@kbn/fleet-plugin/common';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { debounce } from 'lodash';
import type {
  AlertingAuthorization,
  AlertingServerStart,
  RulesClient as RulesClientApi,
} from '@kbn/alerting-plugin/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { RulesClient } from '@kbn/alerting-plugin/server/rules_client';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { FleetActionsClientInterface } from '@kbn/fleet-plugin/server/services/actions/types';
import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import type { Space } from '@kbn/spaces-plugin/common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesServiceStart } from '@kbn/spaces-plugin/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { EncryptedSavedObjectsPluginStart } from '@kbn/encrypted-saved-objects-plugin/server';
import {
  ScriptsLibraryClient,
  type ScriptsLibraryClientInterface,
} from './services/scripts_library';
import { EndpointError } from '../../common/endpoint/errors';
import {
  installScriptsLibraryIndexTemplates,
  SCRIPTS_LIBRARY_SAVED_OBJECT_TYPE,
} from './lib/scripts_library';
import type { OptInStatusMetadata, ReferenceDataClientInterface } from './lib/reference_data';
import { REF_DATA_KEYS, ReferenceDataClient } from './lib/reference_data';
import type { TelemetryConfigProvider } from '../../common/telemetry_config/telemetry_config_provider';
import { SavedObjectsClientFactory } from './services/saved_objects';
import type { ResponseActionsClient } from './services';
import { getResponseActionsClient, NormalizedExternalConnectorClient } from './services';
import {
  getAgentPolicyCreateCallback,
  getAgentPolicyPostUpdateCallback,
  getAgentPolicyUpdateCallback,
  getPackagePolicyCreateCallback,
  getPackagePolicyDeleteCallback,
  getPackagePolicyPostCreateCallback,
  getPackagePolicyPostUpdateCallback,
  getPackagePolicyUpdateCallback,
} from '../fleet_integration/fleet_integration';
import type { ManifestManager } from './services/artifacts';
import type { ConfigType } from '../config';
import type { IRequestContextFactory } from '../request_context_factory';
import type { LicenseService } from '../../common/license';
import { EndpointMetadataService } from './services/metadata';
import {
  EndpointAppContentServicesNotSetUpError,
  EndpointAppContentServicesNotStartedError,
} from './errors';
import type {
  EndpointFleetServicesFactoryInterface,
  EndpointInternalFleetServicesInterface,
} from './services/fleet/endpoint_fleet_services_factory';
import { EndpointFleetServicesFactory } from './services/fleet/endpoint_fleet_services_factory';
import { registerListsPluginEndpointExtensionPoints } from '../lists_integration';
import type { EndpointAuthz } from '../../common/endpoint/types/authz';
import { calculateEndpointAuthz } from '../../common/endpoint/service/authz';
import type { FeatureUsageService } from './services/feature_usage/service';
import type { ExperimentalFeatures } from '../../common/experimental_features';
import type { ProductFeaturesService } from '../lib/product_features_service/product_features_service';
import type { ResponseActionAgentType } from '../../common/endpoint/service/response_actions/constants';
import { ScopedEndpointArtifactListClient } from './services/scoped_endpoint_artifact_list_client';
import { SimpleMemCache } from './lib/simple_mem_cache';
import { hasConnectedRemoteClusters } from './utils/ccs_utils';
import {
  CHECK_METADATA_TRANSFORMS_TASK_ID,
  isBackingOffReinstallBeforeV2,
} from './lib/metadata/check_metadata_transforms_task';
import { setYaraLogger } from './lib/libyara';
import {
  EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE,
  ExportProviderKeyClient,
  type ExportProviderKeyClientInterface,
  type ExportProviderKeyService,
} from './lib/export_provider_keys';

/** Time-to-live (seconds) for the cached CCS applicability check backing `isCcsEnabled` */
const CCS_CACHE_TTL_SECONDS = 60;
/** Single cache key used by `isCcsEnabled` (the cache only ever holds this one entry) */
const CCS_CACHE_KEY = 'isCcsApplicable';
/** A metadata transforms check runs this long (ms) after the last request, so a burst of requests becomes one task run */
export const METADATA_TRANSFORMS_CHECK_DELAY_MS = 30_000;
/** Times a check request is retried while the task is running; covers the task's 4m timeout */
export const METADATA_TRANSFORMS_CHECK_MAX_RETRIES = 10;

export interface EndpointAppContextServiceSetupContract {
  securitySolutionRequestContextFactory: IRequestContextFactory;
  cloud: CloudSetup;
  loggerFactory: LoggerFactory;
  telemetry: AnalyticsServiceSetup;
}

export interface EndpointAppContextServiceStartContract {
  fleetStartServices: FleetStartContract;
  manifestManager: ManifestManager;
  security: SecurityServiceStart;
  alerting: AlertingServerStart;
  config: ConfigType;
  registerListsServerExtension?: ListsServerExtensionRegistrar;
  licenseService: LicenseService;
  exceptionListsClient: ExceptionListClient | undefined;
  cases: CasesServerStart | undefined;
  featureUsageService: FeatureUsageService;
  experimentalFeatures: ExperimentalFeatures;
  /** An internal ES client */
  esClient: ElasticsearchClient;
  /** Used to build the request-scoped, project-routed client that CPS reads fan out on */
  clusterClient: IClusterClient;
  /** Used to build the project-routed search client that CPS search strategies fan out on */
  dataStart: DataPluginStart;
  /**
   * Resolves whether THIS request can fan out: deployment capability AND the
   * `defendCrossProjectSearch` flag AND at least one visible linked project.
   */
  isCpsActive: (request: KibanaRequest) => Promise<boolean>;
  productFeaturesService: ProductFeaturesService;
  savedObjectsServiceStart: SavedObjectsServiceStart;
  connectorActions: ActionsPluginStartContract;
  telemetryConfigProvider: TelemetryConfigProvider;
  spacesService: SpacesServiceStart | undefined;
  agentBuilder?: AgentBuilderPluginStart;
  getExceptionListClient?: ListPluginSetup['getExceptionListClient'];
  /** Used to request an out-of-schedule run of the metadata transforms check task */
  taskManager?: TaskManagerStartContract;
  /** Absent when the encryptedSavedObjects plugin is disabled */
  encryptedSavedObjects?: EncryptedSavedObjectsPluginStart;
  /** `canEncrypt` of the encryptedSavedObjects setup contract: `false` without an encryption key */
  canEncryptSavedObjects: boolean;
}

/**
 * The request-bound half of the CPS primitives, handed out by `EndpointAppContextService.asScoped()`.
 *
 * Services take this rather than a `KibanaRequest` so that they stay independent of the HTTP routing
 * layer. Holding one means the caller had a request identity, which is the precondition for a read to
 * fan out; a service that receives none reads origin-only, exactly as before CPS.
 */
export interface ScopedEndpointServices {
  /** `true` when reads made through this instance fan out across linked projects */
  isCpsRead: () => boolean;
  /** The client for reads against Defend-owned indices. Fleet-owned ones stay on the internal client */
  getEsClient: () => ElasticsearchClient;
  /** The search client the Defend search strategies dispatch through */
  getSearchClient: () => IScopedSearchClient;
  /** The active space, which is also what bounds the set of projects a fanned-out read reaches */
  getSpaceId: () => string;
  /** Resolves the active space, rejecting when it does not exist on this project */
  getSpace: () => Promise<Space>;
}

/**
 * Options for {@link EndpointAppContextService#getInternalResponseActionsClient}.
 *
 * The option set is a discriminated union on `isAutomated` so that the two usage modes are
 * each enforced by construction instead of by review discipline:
 *  - `isAutomated: true` (or omitted) — system/rule-triggered actions (detection-rule response
 *    actions, the pending-actions task runner). Username defaults to the internal `'elastic'`
 *    system user, exactly as before this option existed.
 *  - `isAutomated: false` — analyst/user-initiated actions (e.g. AI Agent skill tools gated
 *    behind HITL confirmation). A `request` is REQUIRED: the username is derived from the
 *    authenticated user so the audit trail never silently attributes a manual action to the
 *    system user. The internal client performs no authz and skips the Enterprise license gate
 *    (manual actions are not Enterprise-gated), so callers MUST still enforce endpoint
 *    privileges via `getEndpointAuthz(request)` with the same privilege the equivalent HTTP
 *    route requires (`withEndpointAuthz(...)`), which carries the license floor.
 */
export type GetInternalResponseActionsClientOptions = {
  spaceId: string;
  agentType?: ResponseActionAgentType;
  /** Used with background task and needed for `UnsecuredActionsClient`  */
  taskId?: string;
  /** Used with background task and needed for `UnsecuredActionsClient`  */
  taskType?: string;
} & (
  | { isAutomated?: true; username?: string; request?: undefined }
  | { isAutomated: false; request: KibanaRequest; username?: undefined }
);

/**
 * A singleton that holds shared services that are initialized during the start up phase
 * of the plugin lifecycle. And stop during the stop phase, if needed.
 */
export class EndpointAppContextService {
  private setupDependencies: EndpointAppContextServiceSetupContract | null = null;
  private startDependencies: EndpointAppContextServiceStartContract | null = null;
  private fleetServicesFactory: EndpointFleetServicesFactoryInterface | null = null;
  private savedObjectsFactoryService: SavedObjectsClientFactory | null = null;
  private exportProviderKeyClient: ExportProviderKeyClient | null = null;
  private readonly ccsCache = new SimpleMemCache({ ttl: CCS_CACHE_TTL_SECONDS });
  /** In-flight `isCcsEnabled` check, shared by the callers that miss the cache at the same time */
  private ccsCheck: Promise<boolean> | undefined;
  /** Bumped by `resetCcsCache`, so a check started before the reset does not cache its result */
  private ccsCacheGeneration = 0;
  /** Whether the last `isCcsEnabled` check failed, so a streak of failures warns only once */
  private ccsCheckFailing = false;
  private metadataTransformsCheckRetries = 0;
  /** Data destinations package policy updates move to, by policy ID, until such an update is saved */
  private readonly pendingMetadataTransformsChecks = new Map<string, Set<string>>();
  private stopped = false;
  private readonly scheduleMetadataTransformsCheck = debounce(() => {
    void this.runMetadataTransformsCheck();
  }, METADATA_TRANSFORMS_CHECK_DELAY_MS);
  // Endpoint auth is per user. Same request = same user (normally)
  // Add optional cache support for duration of request (via WeakMap).
  private readonly authzCache = new WeakMap<KibanaRequest, Promise<EndpointAuthz>>();

  public security: SecurityServiceStart | undefined;

  public setup(dependencies: EndpointAppContextServiceSetupContract) {
    this.setupDependencies = dependencies;
  }

  public start(dependencies: EndpointAppContextServiceStartContract) {
    if (!this.setupDependencies) {
      throw new EndpointAppContentServicesNotSetUpError();
    }

    this.startDependencies = dependencies;
    this.security = dependencies.security;
    this.stopped = false;

    setYaraLogger(this.createLogger('libyara'));

    const isScriptsLibraryEnabled =
      this.startDependencies.experimentalFeatures.responseActionsScriptLibraryManagement;

    if (isScriptsLibraryEnabled) {
      SavedObjectsClientFactory.addSavedObjectHiddenType(SCRIPTS_LIBRARY_SAVED_OBJECT_TYPE);
    }

    // Always: the key cleanup task runs regardless of feature flags
    SavedObjectsClientFactory.addSavedObjectHiddenType(EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE);

    const savedObjectsFactory = new SavedObjectsClientFactory(
      dependencies.savedObjectsServiceStart
    );

    this.savedObjectsFactoryService = savedObjectsFactory;
    this.exportProviderKeyClient = null;
    this.fleetServicesFactory = new EndpointFleetServicesFactory(
      dependencies.fleetStartServices,
      savedObjectsFactory,
      this.createLogger('endpointFleetServices')
    );

    this.registerFleetExtensions();
    this.registerListsExtensions();

    // Setup scripts library
    if (this.startDependencies.experimentalFeatures.responseActionsScriptLibraryManagement) {
      const scriptsLogger = this.createLogger('scriptsLibrarySetup');
      installScriptsLibraryIndexTemplates({
        esClient: this.getInternalEsClient(),
        logger: scriptsLogger,
      }).catch((e) => {
        scriptsLogger.error(e);
      });
    }
  }

  /**
   * Keeps the start dependencies: core stops this plugin while Task Manager can still run its rules,
   * and closes Elasticsearch and saved objects only after all plugins stop, so those rules keep working.
   * Cancels a pending metadata transforms check request and ignores later ones.
   */
  public stop() {
    setYaraLogger(undefined);
    this.stopped = true;
    this.scheduleMetadataTransformsCheck.cancel();
    this.pendingMetadataTransformsChecks.clear();
  }

  private registerListsExtensions() {
    if (this.startDependencies?.registerListsServerExtension) {
      registerListsPluginEndpointExtensionPoints(
        this.startDependencies?.registerListsServerExtension,
        this
      );
    }
  }

  private registerFleetExtensions() {
    if (!this.setupDependencies) {
      throw new EndpointAppContentServicesNotSetUpError();
    }
    if (!this.startDependencies) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    const {
      fleetStartServices: { registerExternalCallback: registerFleetCallback },
      manifestManager,
      alerting,
      licenseService,
      telemetryConfigProvider,
      productFeaturesService,
      experimentalFeatures,
    } = this.startDependencies;
    const logger = this.createLogger('endpointFleetExtension');

    registerFleetCallback(
      'agentPolicyCreate',
      getAgentPolicyCreateCallback(logger, productFeaturesService)
    );
    registerFleetCallback(
      'agentPolicyUpdate',
      getAgentPolicyUpdateCallback(logger, productFeaturesService)
    );

    registerFleetCallback('agentPolicyPostUpdate', getAgentPolicyPostUpdateCallback(this));

    registerFleetCallback(
      'packagePolicyCreate',
      getPackagePolicyCreateCallback(
        logger,
        manifestManager,
        this.setupDependencies.securitySolutionRequestContextFactory,
        alerting,
        licenseService,
        this.setupDependencies.cloud,
        productFeaturesService,
        telemetryConfigProvider,
        experimentalFeatures
      )
    );

    registerFleetCallback('packagePolicyPostCreate', getPackagePolicyPostCreateCallback(this));

    registerFleetCallback(
      'packagePolicyUpdate',
      getPackagePolicyUpdateCallback(
        this,
        this.setupDependencies.cloud,
        productFeaturesService,
        experimentalFeatures
      )
    );

    registerFleetCallback('packagePolicyPostUpdate', getPackagePolicyPostUpdateCallback(this));

    registerFleetCallback('packagePolicyPostDelete', getPackagePolicyDeleteCallback(this));
  }

  /**
   * Property providing access to saved objects client factory
   */
  public get savedObjects(): SavedObjectsClientFactory {
    if (!this.savedObjectsFactoryService) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.savedObjectsFactoryService;
  }

  /**
   * Is kibana running in serverless mode
   */
  public isServerless(): boolean {
    if (!this.setupDependencies) {
      throw new EndpointAppContentServicesNotSetUpError();
    }

    return Boolean(this.setupDependencies.cloud.isServerlessEnabled);
  }

  /**
   * Returns `true` when Cross-Cluster Search (CCS) for Elastic Defend should be applied — i.e. the
   * `defendRemoteOutputCcs` feature flag is enabled AND an Elastic Defend integration policy uses a
   * Fleet output of type `remote_elasticsearch` AND the cluster currently has at least one connected
   * remote cluster. The combined result is cached (see `CCS_CACHE_TTL_SECONDS`) so callers can
   * derive this at every index-pattern build site without repeatedly querying Fleet and
   * `_remote/info` — keeping CCS awareness transparent to the services that read endpoint indices.
   * Callers that miss the cache at the same time share one check.
   *
   * A transient failure of either check resolves to `false` but is NOT cached, so the next call
   * retries instead of serving a stale `false` that would hide remote endpoints.
   */
  public async isCcsEnabled(): Promise<boolean> {
    if (!this.experimentalFeatures.defendRemoteOutputCcs) {
      return false;
    }

    const cached = this.ccsCache.get<boolean>(CCS_CACHE_KEY);
    if (cached !== undefined) {
      return cached;
    }

    if (!this.ccsCheck) {
      const ccsCheck = this.checkCcsApplicable(this.ccsCacheGeneration).finally(() => {
        if (this.ccsCheck === ccsCheck) {
          this.ccsCheck = undefined;
        }
      });
      this.ccsCheck = ccsCheck;
    }

    return this.ccsCheck;
  }

  private async checkCcsApplicable(cacheGeneration: number): Promise<boolean> {
    try {
      if (!this.startDependencies) {
        throw new EndpointAppContentServicesNotStartedError();
      }

      // `_remote/info` goes first: unlike the Fleet check, it reads no saved objects, so a cluster
      // without connected remotes writes no saved object audit log entries on every cache miss
      const isCcsApplicable =
        (await hasConnectedRemoteClusters(this.getInternalEsClient())) &&
        (await this.startDependencies.fleetStartServices.agentPolicyService.isPackageUsingRemoteElasticsearchOutput(
          FLEET_ENDPOINT_PACKAGE
        ));

      if (cacheGeneration === this.ccsCacheGeneration) {
        this.ccsCache.set(CCS_CACHE_KEY, isCcsApplicable);
      }
      this.ccsCheckFailing = false;
      return isCcsApplicable;
    } catch (error) {
      // The request reads local data only instead of failing, and the failure is not cached so a
      // transient error retries on the next call. The first failure of a streak warns, so an
      // operator looking for missing remote endpoints can tell it apart from "no remote output /
      // no remotes connected" without a warning on every request while it keeps failing.
      const logger = this.createLogger('isCcsEnabled');
      const message = `Failed to check remote Elasticsearch output usage or connected remote clusters; reading local data only`;
      if (this.ccsCheckFailing) {
        logger.debug(`${message}: ${error?.stack ?? error}`);
      } else {
        this.ccsCheckFailing = true;
        logger.warn(`${message}: ${error?.message ?? error}`);
      }
      return false;
    }
  }

  /** Drops the cached `isCcsEnabled` result, and any check in flight, so the next call recomputes it */
  public resetCcsCache(): void {
    this.ccsCacheGeneration++;
    this.ccsCheck = undefined;
    this.ccsCache.delete(CCS_CACHE_KEY);
  }

  /**
   * Requests a run of the metadata transforms check task, which reconciles the
   * installed endpoint transforms with the current remote output usage. The run starts
   * `METADATA_TRANSFORMS_CHECK_DELAY_MS` after the last request, so bulk policy updates (one Fleet
   * callback per policy) cause a single task run. Never throws.
   */
  public requestMetadataTransformsCheck(): void {
    if (this.stopped) {
      return;
    }

    this.metadataTransformsCheckRetries = 0;
    this.scheduleMetadataTransformsCheck();
  }

  /**
   * Records that an update of the package policy moves its data to `dataDestination`. Fleet runs the
   * update callback before it saves the policy, so the check is requested by
   * `requestPendingMetadataTransformsCheck` from the post-update callback, once a policy with that
   * destination is saved.
   */
  public addPendingMetadataTransformsCheck(packagePolicyId: string, dataDestination: string): void {
    const dataDestinations = this.pendingMetadataTransformsChecks.get(packagePolicyId) ?? new Set();
    dataDestinations.add(dataDestination);
    this.pendingMetadataTransformsChecks.set(packagePolicyId, dataDestinations);
  }

  /**
   * Requests the metadata transforms check recorded for a saved package policy, if an update moving
   * it to the saved `dataDestination` was recorded. Another update of the same policy saved first
   * keeps a different destination, so it leaves the record alone. An update rejected after it was
   * recorded leaves its record until a policy with that destination is saved.
   */
  public requestPendingMetadataTransformsCheck(
    packagePolicyId: string,
    dataDestination: string
  ): void {
    const dataDestinations = this.pendingMetadataTransformsChecks.get(packagePolicyId);
    if (!dataDestinations?.delete(dataDestination)) {
      return;
    }
    if (!dataDestinations.size) {
      this.pendingMetadataTransformsChecks.delete(packagePolicyId);
    }
    this.requestMetadataTransformsCheck();
  }

  /** A task that cannot be read is not held back: `runSoon` reads it again and reports its own failure */
  private async isMetadataTransformsReinstallBackingOffBeforeV2(
    taskManager: TaskManagerStartContract
  ): Promise<boolean> {
    try {
      return isBackingOffReinstallBeforeV2(
        await taskManager.get(CHECK_METADATA_TRANSFORMS_TASK_ID)
      );
    } catch (error) {
      this.createLogger('requestMetadataTransformsCheck').debug(
        `Unable to read task [${CHECK_METADATA_TRANSFORMS_TASK_ID}], requesting its run anyway: ${error.message}`
      );
      return false;
    }
  }

  private async runMetadataTransformsCheck(): Promise<void> {
    const taskManager = this.startDependencies?.taskManager;

    if (!taskManager) {
      return;
    }

    // every request goes through here (Kibana start and Fleet changes), so none of them retries
    // a reinstall backoff that a task stored before task state v2 only keeps in its `runAt`
    if (await this.isMetadataTransformsReinstallBackingOffBeforeV2(taskManager)) {
      this.createLogger('requestMetadataTransformsCheck').debug(
        `Task [${CHECK_METADATA_TRANSFORMS_TASK_ID}] backs off a missing transforms reinstall since before task state v2, it runs at its retry time`
      );
      return;
    }

    try {
      await taskManager.runSoon(CHECK_METADATA_TRANSFORMS_TASK_ID);
    } catch (error) {
      if (
        error instanceof TaskAlreadyRunningError &&
        !this.stopped &&
        this.metadataTransformsCheckRetries < METADATA_TRANSFORMS_CHECK_MAX_RETRIES
      ) {
        // The running task may have read the transforms before the change that requested this run
        this.metadataTransformsCheckRetries++;
        this.scheduleMetadataTransformsCheck();
        return;
      }

      // Expected when the task is not (yet) scheduled, or still running once the retries are used up
      this.createLogger('requestMetadataTransformsCheck').debug(
        `Unable to request a run of task [${CHECK_METADATA_TRANSFORMS_TASK_ID}]: ${error.message}`
      );
    }
  }

  public getInternalEsClient(): ElasticsearchClient {
    if (!this.startDependencies?.esClient) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.esClient;
  }

  /** `true` when this request can fan out across linked projects via Cross-Project Search */
  public async isCpsActive(request: KibanaRequest): Promise<boolean> {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.isCpsActive(request);
  }

  /**
   * `true` when this particular read fans out. Background callers hold no request identity, so they
   * stay origin-only even with CPS on, and must keep the pre-CPS space semantics along with it:
   * client choice and space filtering have to agree on one answer or a local document can be
   * filtered out of an origin-only read.
   */
  public async isCpsRead(request?: KibanaRequest): Promise<boolean> {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    // Resolved before `isCpsActive`, because whether this deployment could fan out at all is only
    // knowable per request now, and a caller with no request identity can never fan out regardless.
    if (!request) {
      this.createLogger('isCpsRead').debug(
        'This read was requested without a KibanaRequest, so it cannot fan out and will return origin data only'
      );

      return false;
    }

    return this.startDependencies.isCpsActive(request);
  }

  /** The client for reads against Defend-owned indices. Fleet-owned ones keep `getInternalEsClient()` */
  public async getReadEsClient(request?: KibanaRequest): Promise<ElasticsearchClient> {
    if (!this.startDependencies?.clusterClient) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    // `isCpsRead` first, so a caller with no request gets its breadcrumb; the second half narrows
    if (!(await this.isCpsRead(request)) || !request) {
      return this.getInternalEsClient();
    }

    return this.startDependencies.clusterClient.asScoped(request, { projectRouting: 'space' })
      .asCurrentUser;
  }

  /**
   * The search client the Defend search strategies dispatch through. Carries the same routing as
   * `getReadEsClient()` when CPS is on, so callers do not branch on the flag themselves.
   */
  public async getScopedSearchClient(request: KibanaRequest): Promise<IScopedSearchClient> {
    if (!this.startDependencies?.dataStart) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    const { dataStart } = this.startDependencies;

    return (await this.isCpsActive(request))
      ? dataStart.search.asScoped(request, { projectRouting: 'space' })
      : dataStart.search.asScoped(request);
  }

  /**
   * A request-bound view of the three CPS primitives above, so the services that need them do not
   * have to take a `KibanaRequest` of their own. The server-side services are deliberately detached
   * from the HTTP routing layer; handing them this instead keeps that separation while still making
   * "this read can fan out" visible in their signatures. A service that receives no scoped instance
   * cannot fan out, which is the same rule `isCpsRead` applies to a missing request.
   *
   * This is the async boundary: whether the request can fan out is now per-request and requires an
   * ES round trip, so it is resolved once here and handed to services as a plain boolean. Keeping
   * `ScopedEndpointServices` members synchronous leaves the downstream service signatures untouched.
   *
   * Modelled on `getScopedEndpointArtifactClient()`, which hands out a request-scoped service object
   * in the same way.
   */
  public async asScoped(request: KibanaRequest): Promise<ScopedEndpointServices> {
    const cpsRead = await this.isCpsRead(request);
    const esClient = await this.getReadEsClient(request);
    const searchClient = await this.getScopedSearchClient(request);

    return {
      isCpsRead: () => cpsRead,
      getEsClient: () => esClient,
      getSearchClient: () => searchClient,
      getSpaceId: () => this.getActiveSpaceId(request),
      getSpace: () => this.getActiveSpace(request),
    };
  }

  public getAgentBuilder(): AgentBuilderPluginStart {
    if (this.startDependencies?.agentBuilder == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.agentBuilder;
  }

  public getFleetAgentService(): FleetStartContract['agentService'] {
    if (!this.startDependencies?.fleetStartServices) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.fleetStartServices.agentService;
  }

  private getFleetAuthzService(): FleetStartContract['authz'] {
    if (!this.startDependencies?.fleetStartServices) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.fleetStartServices.authz;
  }

  public createLogger(...contextParts: string[]) {
    if (!this.setupDependencies?.loggerFactory) {
      throw new EndpointAppContentServicesNotSetUpError();
    }

    return this.setupDependencies.loggerFactory.get(...contextParts);
  }

  /**
   * Username of the authenticated user for a request, or `'unknown'` when the user cannot be
   * resolved (unauthenticated request, security plugin absent, or service not started) — matching
   * the `user?.username || 'unknown'` convention of the response actions HTTP routes. Used to
   * attribute agent-dispatched response actions to the initiating analyst for the audit trail;
   * never returns the system user (`'elastic'`) for an unresolved caller.
   */
  public getCurrentUsername(request: KibanaRequest): string {
    return this.security?.authc.getCurrentUser(request)?.username ?? 'unknown';
  }

  /**
   * Resolves the Endpoint authz for the user on the given request. With caching.
   */
  public getEndpointAuthz(
    request: KibanaRequest,
    options: { cache: true }
  ): Promise<Readonly<EndpointAuthz>>;

  /**
   * Resolves the Endpoint authz for the user on the given request. Uncached.
   */
  public getEndpointAuthz(
    request: KibanaRequest,
    options?: { cache?: false }
  ): Promise<EndpointAuthz>;

  public async getEndpointAuthz(
    request: KibanaRequest,
    { cache = false }: { cache?: boolean } = {}
  ): Promise<EndpointAuthz> {
    if (!cache) {
      return this.resolveEndpointAuthz(request);
    }

    let promise = this.authzCache.get(request);

    if (!promise) {
      promise = this.resolveEndpointAuthz(request)
        .then((authz) => Object.freeze(authz))
        .catch((error) => {
          this.authzCache.delete(request);
          throw error;
        });
      this.authzCache.set(request, promise);
    }

    return promise;
  }

  private async resolveEndpointAuthz(request: KibanaRequest): Promise<EndpointAuthz> {
    if (!this.startDependencies?.productFeaturesService) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    const fleetAuthz = await this.getFleetAuthzService().fromRequest(request);
    const userRoles = this.security?.authc.getCurrentUser(request)?.roles ?? [];
    return calculateEndpointAuthz(
      this.getLicenseService(),
      fleetAuthz,
      userRoles,
      this.isServerless(),
      this.startDependencies.productFeaturesService
    );
  }

  public getEndpointMetadataService(spaceId: string = DEFAULT_SPACE_ID): EndpointMetadataService {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return new EndpointMetadataService(this, spaceId);
  }

  /**
   * SpaceId should be defined if wanting go get back an internal client that is scoped to a given space id
   * @param spaceId
   * @param unscoped
   */
  public getInternalFleetServices(
    spaceId?: string,
    unscoped: boolean = false
  ): EndpointInternalFleetServicesInterface {
    if (this.fleetServicesFactory === null) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.fleetServicesFactory.asInternalUser(spaceId, unscoped);
  }

  public getManifestManager(): ManifestManager | undefined {
    return this.startDependencies?.manifestManager;
  }

  public getLicenseService(): LicenseService {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.licenseService;
  }

  public getProductFeaturesService(): ProductFeaturesService {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.productFeaturesService;
  }

  public getCloudSetup(): CloudSetup {
    if (!this.setupDependencies?.cloud) {
      throw new EndpointAppContentServicesNotSetUpError();
    }

    return this.setupDependencies.cloud;
  }

  public getTelemetryConfigProvider(): TelemetryConfigProvider {
    if (!this.startDependencies?.telemetryConfigProvider) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.telemetryConfigProvider;
  }

  public async getCasesClient(req: KibanaRequest): Promise<CasesClient> {
    if (this.startDependencies?.cases == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.cases.getCasesClientWithRequest(req);
  }

  public async getRulesClient(req: KibanaRequest): Promise<RulesClientApi> {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.alerting.getRulesClientWithRequest(req);
  }

  public async getAlertingAuthorization(
    req: KibanaRequest
  ): Promise<PublicMethodsOf<AlertingAuthorization>> {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.alerting.getAlertingAuthorizationWithRequest(req);
  }

  public getFeatureUsageService(): FeatureUsageService {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }
    return this.startDependencies.featureUsageService;
  }

  public get experimentalFeatures(): ExperimentalFeatures {
    if (this.startDependencies == null) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.experimentalFeatures;
  }

  public getExceptionListsClient(): ExceptionListClient {
    if (!this.startDependencies?.exceptionListsClient) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.exceptionListsClient;
  }

  public getScopedEndpointArtifactClient(
    savedObjectsClient: SavedObjectsClientContract,
    request: KibanaRequest,
    username: string
  ): ScopedEndpointArtifactListClient {
    if (!this.startDependencies?.getExceptionListClient) {
      throw new EndpointError('Endpoint artifact client unavailable: lists plugin is not enabled');
    }

    const client = this.startDependencies.getExceptionListClient(
      savedObjectsClient,
      username,
      false
    );
    return new ScopedEndpointArtifactListClient(client, this, request);
  }

  public getMessageSigningService(): MessageSigningServiceInterface {
    if (!this.startDependencies?.fleetStartServices.messageSigningService) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies?.fleetStartServices.messageSigningService;
  }

  public getInternalResponseActionsClient({
    agentType = 'endpoint',
    username = 'elastic',
    taskId,
    taskType,
    spaceId,
    isAutomated = true,
    request,
  }: GetInternalResponseActionsClientOptions): ResponseActionsClient {
    if (!this.startDependencies?.esClient) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return getResponseActionsClient(agentType, {
      endpointService: this,
      esClient: this.startDependencies.esClient,
      username: isAutomated ? username : this.getCurrentUsername(request as KibanaRequest),
      spaceId,
      isAutomated,
      connectorActions: new NormalizedExternalConnectorClient(
        this.startDependencies.connectorActions.getUnsecuredActionsClient(),
        this.createLogger('responseActions'),
        {
          spaceId,
          relatedSavedObjects:
            taskId && taskType
              ? [
                  {
                    id: taskId,
                    type: taskType,
                  },
                ]
              : undefined,
        }
      ),
    });
  }

  public async getFleetToHostFilesClient() {
    if (!this.startDependencies?.fleetStartServices) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.fleetStartServices.createFilesClient.toHost(
      'endpoint',
      this.startDependencies.config.maxUploadResponseActionFileBytes
    );
  }

  public async getFleetFromHostFilesClient(): Promise<FleetFromHostFileClientInterface> {
    if (!this.startDependencies?.fleetStartServices) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.fleetStartServices.createFilesClient.fromHost('endpoint');
  }

  public async getFleetActionsClient(): Promise<FleetActionsClientInterface> {
    if (!this.startDependencies?.fleetStartServices) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.fleetStartServices.createFleetActionsClient('endpoint');
  }

  public getTelemetryService(): AnalyticsServiceSetup {
    if (!this.setupDependencies?.telemetry) {
      throw new EndpointAppContentServicesNotSetUpError();
    }
    return this.setupDependencies.telemetry;
  }

  public getActiveSpace(httpRequest: KibanaRequest): Promise<Space> {
    if (!this.startDependencies?.spacesService) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return this.startDependencies.spacesService.getActiveSpace(httpRequest);
  }

  public getActiveSpaceId(httpRequest: KibanaRequest): string {
    return httpRequest.spaceId;
  }

  public getAccessibleSpaces(httpRequest: KibanaRequest): Promise<Space[]> {
    if (!this.startDependencies?.spacesService) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    const spacesClient = this.startDependencies.spacesService.createSpacesClient(httpRequest);
    return spacesClient.getAll();
  }

  public getReferenceDataClient(): ReferenceDataClientInterface {
    if (!this.startDependencies?.savedObjectsServiceStart) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    return new ReferenceDataClient(
      this.savedObjects.createInternalScopedSoClient({ readonly: false }),
      this.experimentalFeatures,
      this.createLogger('ReferenceDataClient')
    );
  }

  /**
   * Returns true if Endpoint Exceptions move FF is enabled AND the user has opted in
   * to per-policy Endpoint Exceptions.
   */
  public async isEndpointExceptionsPerPolicyEnabled(): Promise<boolean> {
    if (!this.startDependencies) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    if (!this.startDependencies.experimentalFeatures.endpointExceptionsMovedUnderManagement) {
      return false;
    }

    const referenceDataClient = this.getReferenceDataClient();

    const optInStatusMetadata = await referenceDataClient.get<OptInStatusMetadata>(
      REF_DATA_KEYS.endpointExceptionsPerPolicyOptInStatus
    );

    return optInStatusMetadata.metadata.status;
  }

  public getServerConfigValue<TKey extends keyof ConfigType = keyof ConfigType>(
    key: TKey
  ): ConfigType[TKey] {
    if (!this.startDependencies?.config) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    if (!Object.prototype.hasOwnProperty.call(this.startDependencies.config, key)) {
      throw new EndpointError(`Missing config value for key: ${key}`);
    }

    return this.startDependencies.config[key];
  }

  getScriptsLibraryClient(
    spaceId: string,
    username: string,
    rulesClient?: RulesClient
  ): ScriptsLibraryClientInterface {
    return new ScriptsLibraryClient({
      spaceId,
      username,
      endpointService: this,
      rulesClient,
    });
  }

  /** Server-internal access to the stored export provider keys */
  public getExportProviderKeyClient(): ExportProviderKeyClientInterface {
    if (!this.startDependencies) {
      throw new EndpointAppContentServicesNotStartedError();
    }

    if (!this.exportProviderKeyClient) {
      this.exportProviderKeyClient = new ExportProviderKeyClient({
        savedObjects: this.savedObjects,
        encryptedSavedObjects: this.startDependencies.encryptedSavedObjects,
        canEncrypt: this.startDependencies.canEncryptSavedObjects,
        auditLogger: this.security?.audit.withoutRequest,
        logger: this.createLogger('ExportProviderKeyClient'),
      });
    }

    return this.exportProviderKeyClient;
  }

  /** Read side of the stored export provider keys (decrypted account keys) */
  public getExportProviderKeyService(): ExportProviderKeyService {
    return this.getExportProviderKeyClient();
  }
}
