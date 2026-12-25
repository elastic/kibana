/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Subscription } from 'rxjs';
import { map } from 'rxjs';

import type { CloudSetup, CloudStart } from '@kbn/cloud-plugin/server';
import type { TypeOf } from '@kbn/config-schema';
import type {
  CoreSetup,
  CoreStart,
  ISavedObjectTypeRegistry,
  KibanaRequest,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { CoreSecurityDelegateServiceAccounts } from '@kbn/core-security-server';
import type {
  EncryptedSavedObjectsPluginSetup,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { FeaturesPluginSetup, FeaturesPluginStart } from '@kbn/features-plugin/server';
import type { LicensingPluginSetup, LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type {
  AuditServiceSetup,
  AuthorizationServiceSetup,
  SecurityPluginSetup as SecurityPluginSetupWithoutDeprecatedMembers,
  SecurityPluginStart,
} from '@kbn/security-plugin-types-server';
import type { SpacesPluginSetup, SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';

import { AnalyticsService } from './analytics';
import type { AnonymousAccessServiceStart } from './anonymous_access';
import { AnonymousAccessService } from './anonymous_access';
import { AuditService } from './audit';
import type { InternalAuthenticationServiceStart } from './authentication';
import { AuthenticationService } from './authentication';
import type { AuthorizationServiceSetupInternal } from './authorization';
import { AuthorizationService } from './authorization';
import { OlsService } from './authorization/ols/ols_service';
import { buildSecurityApi, buildUserProfileApi } from './build_delegate_apis';
import type { ConfigSchema, ConfigType } from './config';
import { createConfig } from './config';
import { getPrivilegeDeprecationsService, registerKibanaUserRoleDeprecation } from './deprecations';
import { ElasticsearchService } from './elasticsearch';
import type { SecurityFeatureUsageServiceStart } from './feature_usage';
import { SecurityFeatureUsageService } from './feature_usage';
import { securityFeatures } from './features';
import type { FipsServiceSetupInternal } from './fips';
import { FipsService } from './fips';
import { defineRoutes } from './routes';
import { setupSavedObjects } from './saved_objects';
import type { CloudProjectContext, ServiceAccountsServiceStart } from './service_accounts';
import {
  registerServiceAccountCredentialSavedObjectType,
  registerWorkloadBindingSavedObjectType,
  ServiceAccountsService,
} from './service_accounts';
import type { Session } from './session_management';
import { SessionManagementService } from './session_management';
import { setupSpacesClient } from './spaces';
import { KIBANA_SOLUTION_TO_UIAM_PROJECT_TYPE, UiamService } from './uiam';
import { registerSecurityUsageCollector } from './usage_collector';
import { UserProfileService } from './user_profile';
import type { UserProfileServiceStartInternal } from './user_profile';
import type { AuthenticatedUser, SecurityLicense } from '../common';
import { SecurityLicenseService } from '../common/licensing';

export type SpacesService = Pick<
  SpacesPluginSetup['spacesService'],
  'getSpaceId' | 'namespaceToSpaceId'
>;

/**
 * Describes public Security plugin contract returned at the `setup` stage.
 */
export interface SecurityPluginSetup extends SecurityPluginSetupWithoutDeprecatedMembers {
  /**
   * @deprecated Use `authc` methods from the `SecurityServiceStart` contract instead.
   */
  authc: {
    getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  };
  /**
   * @deprecated Use `authz` methods from the `SecurityServiceStart` contract instead.
   */
  authz: AuthorizationServiceSetup;
}

export interface PluginSetupDependencies {
  encryptedSavedObjects: EncryptedSavedObjectsPluginSetup;
  features: FeaturesPluginSetup;
  licensing: LicensingPluginSetup;
  taskManager: TaskManagerSetupContract;
  usageCollection?: UsageCollectionSetup;
  spaces?: SpacesPluginSetup;
  cloud?: CloudSetup;
}

export interface PluginStartDependencies {
  cloud?: CloudStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  features: FeaturesPluginStart;
  licensing: LicensingPluginStart;
  taskManager: TaskManagerStartContract;
  spaces?: SpacesPluginStart;
}

/**
 * Represents Security Plugin instance that will be managed by the Kibana plugin system.
 */
export class SecurityPlugin implements Plugin<
  SecurityPluginSetup,
  SecurityPluginStart,
  PluginSetupDependencies
> {
  private readonly logger: Logger;
  private authorizationSetup?: AuthorizationServiceSetupInternal;
  private auditSetup?: AuditServiceSetup;

  private configSubscription?: Subscription;

  private config?: ConfigType;
  private readonly getConfig = () => {
    if (!this.config) {
      throw new Error('Config is not available.');
    }
    return this.config;
  };

  private uiam?: UiamService;
  private readonly getUiam = () => {
    if (!this.uiam) {
      throw new Error('UIAM service is not available.');
    }
    return this.uiam;
  };

  private session?: Session;
  private readonly getSession = () => {
    if (!this.session) {
      throw new Error('Session is not available.');
    }
    return this.session;
  };

  private kibanaIndexName?: string;
  private readonly getKibanaIndexName = () => {
    if (!this.kibanaIndexName) {
      throw new Error('Kibana index name is not available.');
    }
    return this.kibanaIndexName;
  };

  private readonly authenticationService: AuthenticationService;
  private authenticationStart?: InternalAuthenticationServiceStart;
  private readonly getAuthentication = () => {
    if (!this.authenticationStart) {
      throw new Error(`authenticationStart is not registered!`);
    }
    return this.authenticationStart;
  };

  /**
   * Captured during `setup`: the project identifiers only exist on the cloud plugin's setup
   * contract, but service accounts are started later.
   */
  private cloudProjectContext?: CloudProjectContext;

  private readonly serviceAccountsService: ServiceAccountsService;
  private serviceAccountsStart?: ServiceAccountsServiceStart | null;
  /** What Core knows about workload types, handed back when the security delegate registers. */
  private workloadTypes?: CoreSecurityDelegateServiceAccounts;
  private readonly getWorkloadTypes = () => {
    if (!this.workloadTypes) {
      throw new Error(`workloadTypes is not registered!`);
    }
    return this.workloadTypes;
  };
  private canEncryptSavedObjects = false;
  /**
   * Returns the service account management API, or `null` when service accounts are
   * not enabled for this deployment.
   */
  private readonly getServiceAccountsService = () => {
    if (this.serviceAccountsStart === undefined) {
      throw new Error(`serviceAccountsStart is not registered!`);
    }
    return this.serviceAccountsStart;
  };

  private readonly featureUsageService = new SecurityFeatureUsageService();
  private featureUsageServiceStart?: SecurityFeatureUsageServiceStart;
  private readonly getFeatureUsageService = () => {
    if (!this.featureUsageServiceStart) {
      throw new Error(`featureUsageServiceStart is not registered!`);
    }
    return this.featureUsageServiceStart;
  };

  private readonly auditService: AuditService;
  private readonly securityLicenseService = new SecurityLicenseService();
  private securityLicense?: SecurityLicense;
  private readonly analyticsService: AnalyticsService;
  private readonly authorizationService = new AuthorizationService();
  private readonly elasticsearchService: ElasticsearchService;
  private readonly sessionManagementService: SessionManagementService;
  private readonly anonymousAccessService: AnonymousAccessService;
  private anonymousAccessStart?: AnonymousAccessServiceStart;
  private readonly getAnonymousAccess = () => {
    if (!this.anonymousAccessStart) {
      throw new Error(`anonymousAccessStart is not registered!`);
    }
    return this.anonymousAccessStart;
  };

  private readonly userProfileService: UserProfileService;
  private userProfileStart?: UserProfileServiceStartInternal;

  private readonly getUserProfileService = () => {
    if (!this.userProfileStart) {
      throw new Error(`userProfileStart is not registered!`);
    }
    return this.userProfileStart;
  };

  private readonly fipsService: FipsService;
  private fipsServiceSetup?: FipsServiceSetupInternal;

  private olsService?: OlsService;

  private readonly getOlsService = () => {
    if (!this.olsService) {
      throw new Error(`olsService is not registered!`);
    }
    return this.olsService;
  };

  private elasticsearchUrl?: string;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = this.initializerContext.logger.get();

    this.authenticationService = new AuthenticationService(
      this.initializerContext.logger.get('authentication')
    );
    this.auditService = new AuditService(this.initializerContext.logger.get('audit'));
    this.serviceAccountsService = new ServiceAccountsService(
      this.initializerContext.logger.get('service-accounts')
    );

    this.elasticsearchService = new ElasticsearchService(
      this.initializerContext.logger.get('elasticsearch')
    );
    this.sessionManagementService = new SessionManagementService(
      this.initializerContext.logger.get('session')
    );
    this.anonymousAccessService = new AnonymousAccessService(
      this.initializerContext.logger.get('anonymous-access'),
      this.getConfig
    );
    this.userProfileService = new UserProfileService(
      this.initializerContext.logger.get('user-profile')
    );

    this.analyticsService = new AnalyticsService(this.initializerContext.logger.get('analytics'));

    this.fipsService = new FipsService(this.initializerContext.logger.get('fips'));
  }

  public setup(
    core: CoreSetup<PluginStartDependencies, SecurityPluginStart>,
    {
      encryptedSavedObjects,
      features,
      licensing,
      taskManager,
      usageCollection,
      spaces,
      cloud,
    }: PluginSetupDependencies
  ) {
    // The dependency is optional in the manifest only so anonymous pages can omit its browser bundle.
    // Server-side security privileges must always be registered by the features plugin.
    if (!features) {
      throw new Error('The features plugin is required for security privilege registration.');
    }

    this.kibanaIndexName = core.savedObjects.getDefaultIndex();
    this.canEncryptSavedObjects = encryptedSavedObjects.canEncrypt;

    // Registered unconditionally, even when service accounts are disabled: a saved object type
    // that comes and goes with a feature flag leaves its documents unreadable on any deployment
    // that once had the feature on.
    registerWorkloadBindingSavedObjectType(core.savedObjects, encryptedSavedObjects);
    registerServiceAccountCredentialSavedObjectType(core.savedObjects, encryptedSavedObjects);
    const config$ = this.initializerContext.config.create<TypeOf<typeof ConfigSchema>>().pipe(
      map((rawConfig) =>
        createConfig(rawConfig, this.initializerContext.logger.get('config'), {
          isTLSEnabled: core.http.getServerInfo().protocol === 'https',
        })
      )
    );
    this.configSubscription = config$.subscribe((config) => {
      this.config = config;
    });

    const config = this.getConfig();

    if (
      this.initializerContext.env.packageInfo.buildFlavor === 'serverless' &&
      !config.uiam?.enabled
    ) {
      throw new Error('`xpack.security.uiam.enabled` must be `true` on serverless deployments.');
    }

    const kibanaIndexName = this.getKibanaIndexName();

    // A subset of `start` services we need during `setup`.
    const startServicesPromise = core.getStartServices().then(([coreServices, depsServices]) => ({
      elasticsearch: coreServices.elasticsearch,
      features: depsServices.features,
    }));

    const { license } = this.securityLicenseService.setup({
      license$: licensing.license$,
    });
    this.securityLicense = license;
    const organizationId = cloud?.organizationId;
    const projectId = cloud?.serverless?.projectId;
    const projectType = cloud?.serverless?.projectType
      ? KIBANA_SOLUTION_TO_UIAM_PROJECT_TYPE[cloud.serverless.projectType]
      : undefined;
    this.cloudProjectContext =
      organizationId && projectId && projectType
        ? { organizationId, projectId, projectType }
        : undefined;

    securityFeatures.forEach((securityFeature) =>
      features.registerElasticsearchFeature(securityFeature)
    );

    if (cloud?.cloudId) {
      this.elasticsearchUrl = this.decodeElasticsearchUrlFromCloudId(cloud.cloudId);
    }

    this.elasticsearchService.setup({ license, status: core.status });
    this.featureUsageService.setup({ featureUsage: licensing.featureUsage });
    this.sessionManagementService.setup({ config, http: core.http, taskManager });
    this.serviceAccountsService.setup({ taskManager });
    this.authenticationService.setup({
      http: core.http,
      elasticsearch: core.elasticsearch,
      config,
      license,
      customBranding: core.customBranding,
      getServiceAccounts: () => this.serviceAccountsStart ?? null,
    });

    registerSecurityUsageCollector({
      usageCollection,
      config,
      license,
      logger: this.logger.get('usage'),
      getServiceAccounts: () => this.serviceAccountsStart,
    });

    const getCurrentUser = (request: KibanaRequest) =>
      this.getAuthentication().getCurrentUser(request);

    this.auditSetup = this.auditService.setup({
      license,
      config: config.audit,
      logging: core.logging,
      http: core.http,
      status: core.status,
      isServerless: this.initializerContext.env.packageInfo.buildFlavor === 'serverless',
      getSpaceId: (request) => request.spaceId,
      getSID: (request) => this.getSession().getSID(request),
      getCurrentUser,
      getFakeRequestPrincipal: (request) =>
        this.serviceAccountsStart?.backend.getFakeRequestPrincipal(request) ?? null,
      recordAuditLoggingUsage: () => this.getFeatureUsageService().recordAuditLoggingUsage(),
    });

    this.anonymousAccessService.setup();

    this.authorizationSetup = this.authorizationService.setup({
      http: core.http,
      capabilities: core.capabilities,
      getClusterClient: () =>
        startServicesPromise.then(({ elasticsearch }) => elasticsearch.client),
      license,
      loggers: this.initializerContext.logger,
      kibanaIndexName,
      packageVersion: this.initializerContext.env.packageInfo.version,
      getSpacesService: () => spaces?.spacesService,
      features,
      getCurrentUser,
      customBranding: core.customBranding,
      // The OLS service exists only after start. Checks made before it skip recovery.
      getPrivilegeCheckRecovery: () => this.olsService,
    });

    this.userProfileService.setup({ authz: this.authorizationSetup, license });

    this.fipsServiceSetup = this.fipsService.setup({ config, license });
    this.fipsServiceSetup.validateLicenseForFips();

    let getTypeRegistrySync: (() => ISavedObjectTypeRegistry) | undefined;
    void core.getStartServices().then(([coreStart]) => {
      getTypeRegistrySync = () => coreStart.savedObjects.getTypeRegistry();
    });

    setupSpacesClient({
      spaces,
      audit: this.auditSetup,
      authz: this.authorizationSetup,
      getCurrentUser,
      getTypeRegistry: () => {
        /**
         * The setup spaces client just registers the callback during setup using `registerClientWrapper` but doesn't invoke it.
         * When `createSpacesClient` is run during `start`, startServices is guaranteed to be passed in
         * and we can use the type registry from there.
         */
        if (!getTypeRegistrySync) {
          throw new Error('Type registry is not available');
        }
        return getTypeRegistrySync();
      },
    });

    setupSavedObjects({
      audit: this.auditSetup,
      authz: this.authorizationSetup,
      savedObjects: core.savedObjects,
      getCurrentUser,
      olsEnabled: config.authz.ols.enabled,
      license,
      getOlsService: this.getOlsService,
      logger: this.logger.get('saved_objects'),
    });

    this.registerDeprecations(core, license);

    ({ serviceAccounts: this.workloadTypes } = core.security.registerSecurityDelegate(
      buildSecurityApi({
        getAuthc: this.getAuthentication.bind(this),
        getSession: this.getSession,
        getServiceAccounts: this.getServiceAccountsService,
        getOlsService: this.getOlsService,
        getUiam: this.getUiam,
        organizationId,
        audit: this.auditSetup,
        config,
        license,
        logger: this.logger,
      })
    ));
    core.userProfile.registerUserProfileDelegate(
      buildUserProfileApi({
        getUserProfile: this.getUserProfileService.bind(this),
      })
    );

    defineRoutes({
      router: core.http.createRouter(),
      basePath: core.http.basePath,
      httpResources: core.http.resources,
      logger: this.initializerContext.logger.get('routes'),
      config,
      config$,
      authz: this.authorizationSetup,
      license,
      getSession: this.getSession,
      getFeatures: () =>
        startServicesPromise.then((services) => services.features.getKibanaFeatures()),
      subFeaturePrivilegeIterator: features.subFeaturePrivilegeIterator,
      getFeatureUsageService: this.getFeatureUsageService,
      getAuthenticationService: this.getAuthentication,
      getAnonymousAccessService: this.getAnonymousAccess,
      getUserProfileService: this.getUserProfileService,
      getServiceAccountsService: this.getServiceAccountsService,
      getOlsService: this.getOlsService,
      getSpaceId: (request) => request.spaceId,
      serverlessProjectId: cloud?.serverless?.projectId,
      serverlessProjectType: cloud?.serverless?.projectType,
      analyticsService: this.analyticsService.setup({ analytics: core.analytics }),
      buildFlavor: this.initializerContext.env.packageInfo.buildFlavor,
      docLinks: core.docLinks,
      i18n: core.i18n,
    });

    return Object.freeze<SecurityPluginSetup>({
      audit: this.auditSetup,
      authc: {
        getCurrentUser,
      },
      authz: {
        actions: this.authorizationSetup.actions,
        checkPrivilegesWithRequest: this.authorizationSetup.checkPrivilegesWithRequest,
        checkUserProfilesPrivileges: this.authorizationSetup.checkUserProfilesPrivileges,
        checkPrivilegesDynamicallyWithRequest:
          this.authorizationSetup.checkPrivilegesDynamicallyWithRequest,
        checkSavedObjectsPrivilegesWithRequest:
          this.authorizationSetup.checkSavedObjectsPrivilegesWithRequest,
        mode: this.authorizationSetup.mode,
      },
      license,
      privilegeDeprecationsService: getPrivilegeDeprecationsService({
        authz: this.authorizationSetup,
        getFeatures: () =>
          startServicesPromise.then((services) => services.features.getKibanaFeatures()),
        license,
        logger: this.logger.get('deprecations'),
      }),
    });
  }

  public start(
    core: CoreStart,
    {
      cloud,
      encryptedSavedObjects,
      features,
      licensing,
      taskManager,
      spaces,
    }: PluginStartDependencies
  ) {
    this.logger.debug('Starting plugin');

    this.featureUsageServiceStart = this.featureUsageService.start({
      featureUsage: licensing.featureUsage,
    });

    const clusterClient = core.elasticsearch.client;
    const { watchOnlineStatus$ } = this.elasticsearchService.start();
    const { session } = this.sessionManagementService.start({
      audit: this.auditSetup!,
      elasticsearchClient: clusterClient.asInternalUser,
      kibanaIndexName: this.getKibanaIndexName(),
      online$: watchOnlineStatus$(),
      taskManager,
    });
    this.session = session;

    const config = this.getConfig();

    const { protocol, hostname, port } = core.http.getServerInfo();
    const serverBaseUrl = `${protocol}://${hostname}:${port}`;

    const kibanaServerResourceURL =
      config.mcp?.oauth2?.metadata?.resource ?? core.http.basePath.publicBaseUrl ?? serverBaseUrl;

    // Shared by every consumer below: constructing a second instance would re-read the
    // configured TLS material and create a second connection pool.
    const uiam = config.uiam?.enabled
      ? new UiamService(this.logger.get('uiam'), config.uiam, {
          kibanaServerResourceURL,
          elasticsearchUrl: this.elasticsearchUrl,
          kibanaVersion: this.initializerContext.env.packageInfo.version,
        })
      : undefined;
    this.uiam = uiam;

    this.userProfileStart = this.userProfileService.start({
      clusterClient,
      session,
      getCurrentUser: core.security.authc.getCurrentUser,
      getPrincipal: core.security.authc.getPrincipal,
      uiam,
    });

    // In serverless, we want to redirect users to the list of projects instead of standard "Logged Out" page.
    const customLogoutURL =
      this.initializerContext.env.packageInfo.buildFlavor === 'serverless'
        ? cloud?.projectsUrl
        : undefined;

    this.authenticationStart = this.authenticationService.start({
      audit: this.auditSetup!,
      clusterClient,
      config,
      featureUsageService: this.featureUsageServiceStart,
      userProfileService: this.userProfileStart,
      http: core.http,
      loggers: this.initializerContext.logger,
      session,
      uiam,
      applicationName: this.authorizationSetup!.applicationName,
      kibanaFeatures: features.getKibanaFeatures(),
      isElasticCloudDeployment: () => cloud?.isCloudEnabled === true,
      customLogoutURL,
      buildFlavor: this.initializerContext.env.packageInfo.buildFlavor,
      userActivity: core.userActivity,
    });

    this.serviceAccountsStart = this.serviceAccountsService.start({
      config,
      isServerless: this.initializerContext.env.packageInfo.buildFlavor === 'serverless',
      license: this.securityLicense!,
      uiam,
      checkPrivilegesWithRequest: this.authorizationSetup!.checkPrivilegesWithRequest,
      audit: this.auditSetup!,
      cloudProjectContext: this.cloudProjectContext,
      clusterClient,
      savedObjects: core.savedObjects,
      encryptedSavedObjects,
      canEncrypt: this.canEncryptSavedObjects,
      getCurrentUser: this.authenticationStart.getCurrentUser,
      getCurrentUserProfileId: (request) =>
        this.getUserProfileService().getCurrentProfileId({ request }),
      getUserProfiles: (uids) => this.getUserProfileService().bulkGet({ uids }),
      getSpaceId: (request) => request.spaceId,
      workloadTypes: this.getWorkloadTypes(),
      taskManager,
      online$: watchOnlineStatus$(),
    });

    this.olsService = new OlsService({
      enabled: config.authz.ols.enabled,
      license: this.securityLicense!,
      spacesEnabled: !!spaces,
      clusterClient,
      authz: this.authorizationSetup!,
      audit: this.auditSetup!,
      policies: core.savedObjects.getTypeRegistry(),
      userProfiles: this.userProfileStart,
      getAuthenticatedPrincipal: core.security.authc.getPrincipal,
      hasSession: async (request) => !!(await session.getSID(request)),
      // Service accounts are read as Kibana, for UIAM and Elasticsearch alike. A disabled account
      // still exists, while a revoked UIAM account doesn't.
      serviceAccountExists: async (id) =>
        !!(await this.serviceAccountsStart?.backend.getSummary(id)),
      logger: this.logger.get('ols'),
    });

    this.authorizationService.start({
      features,
      clusterClient,
      online$: watchOnlineStatus$(),
    });

    this.anonymousAccessStart = this.anonymousAccessService.start({
      capabilities: core.capabilities,
      clusterClient,
      spaces: spaces?.spacesService,
    });

    // Destructure to exclude 'uiam' from the public API
    const { uiam: _uiam, ...publicApiKeys } = this.authenticationStart.apiKeys;

    return Object.freeze<SecurityPluginStart>({
      authc: {
        getCurrentUser: this.authenticationStart.getCurrentUser,
        apiKeys: publicApiKeys,
        systemIdentity: this.authenticationStart.systemIdentity,
      },
      authz: {
        actions: this.authorizationSetup!.actions,
        checkPrivilegesWithRequest: this.authorizationSetup!.checkPrivilegesWithRequest,
        checkUserProfilesPrivileges: this.authorizationSetup!.checkUserProfilesPrivileges,
        checkPrivilegesDynamicallyWithRequest:
          this.authorizationSetup!.checkPrivilegesDynamicallyWithRequest,
        checkSavedObjectsPrivilegesWithRequest:
          this.authorizationSetup!.checkSavedObjectsPrivilegesWithRequest,
        mode: this.authorizationSetup!.mode,
      },
      userProfiles: {
        getCurrent: this.userProfileStart.getCurrent,
        getCurrentProfileId: this.userProfileStart.getCurrentProfileId,
        bulkGet: this.userProfileStart.bulkGet,
        suggest: this.userProfileStart.suggest,
      },
    });
  }

  public async stop() {
    this.logger.debug('Stopping plugin');
    const cleanupStopped = this.serviceAccountsService.stop();

    if (this.configSubscription) {
      this.configSubscription.unsubscribe();
      this.configSubscription = undefined;
    }

    if (this.featureUsageServiceStart) {
      this.featureUsageServiceStart = undefined;
    }

    if (this.authenticationStart) {
      this.authenticationStart = undefined;
    }

    if (this.anonymousAccessStart) {
      this.anonymousAccessStart = undefined;
    }

    this.securityLicenseService.stop();
    this.authorizationService.stop();
    this.sessionManagementService.stop();
    await cleanupStopped;
    this.auditService.stop();
  }

  private registerDeprecations(core: CoreSetup, license: SecurityLicense) {
    const logger = this.logger.get('deprecations');
    registerKibanaUserRoleDeprecation({
      deprecationsService: core.deprecations,
      license,
      logger,
      packageInfo: this.initializerContext.env.packageInfo,
      docLinks: core.docLinks,
    });
  }

  private decodeElasticsearchUrlFromCloudId(cloudId: string): string | undefined {
    this.logger.debug(`CloudId: ${cloudId}`);

    const id = cloudId.split(':').pop();
    if (!id) {
      return undefined;
    }

    try {
      const decoded = Buffer.from(id, 'base64').toString('utf8');
      const parts = decoded.split('$');
      if (parts.length < 2) {
        return undefined;
      }

      const [hostWithPort, esIdWithPort] = parts;
      const [host, defaultPort = '443'] = hostWithPort.split(':');
      const [esId, esPort = defaultPort] = esIdWithPort.split(':');

      const esHost = esId ? `${esId}.${host}` : host;
      const endpoint = `https://${esHost}:${esPort}`;
      this.logger.debug(`Endpoint: ${endpoint}`);
      return endpoint;
    } catch {
      this.logger.debug(`Failed to decode cloud.id: ${cloudId}`);
      return undefined;
    }
  }
}
