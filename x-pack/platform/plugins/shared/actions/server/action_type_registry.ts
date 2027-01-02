/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import type { RunContext, TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { TaskCost } from '@kbn/task-manager-plugin/server';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { TaskTypeGroup } from '@kbn/task-manager-plugin/server/task';
import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ActionType as CommonActionType } from '../common';
import { areValidFeatures, MAX_FEATURE_ID_LENGTH } from '../common';
import type { ActionsConfigurationUtilities } from './actions_config';
import type { ActionExecutionSourceType, ILicenseState, TaskRunnerFactory } from './lib';
import { getActionTypeFeatureUsageName } from './lib';
import type {
  ActionType,
  ActionTypeConfig,
  ActionTypeParams,
  ActionTypeSecrets,
  InMemoryConnector,
} from './types';
import {
  compareDefinitionVersions,
  DEFAULT_CONNECTOR_SPEC_VERSION,
  findSpecVersion,
  isExactSpecVersion,
  parseSpecVersion,
  toSpecVersionPin,
} from './lib/resolve_connector_spec_version';
import { SpecVersionUnavailableError } from './lib/errors';
import { serializeSpecSummary } from './specs_client/lib/serialize_spec_summary';
import { isSandboxCapableConnectorType } from './application/connector/lib/is_sandbox_capable_connector';

const findDefaultSpecVersion = (specs: Map<string, ConnectorSpec>): string | undefined => {
  const latestV1 = findSpecVersion(specs, DEFAULT_CONNECTOR_SPEC_VERSION);
  if (latestV1) {
    return latestV1;
  }

  let highest: { version: string; major: number; minor: number } | undefined;
  for (const version of specs.keys()) {
    const parsed = parseSpecVersion(version);
    if (parsed?.minor === undefined) {
      continue;
    }
    if (
      !highest ||
      parsed.major > highest.major ||
      (parsed.major === highest.major && parsed.minor > highest.minor)
    ) {
      highest = { version, major: parsed.major, minor: parsed.minor };
    }
  }
  return highest?.version;
};

export interface ActionTypeRegistryOpts {
  licensing: LicensingPluginSetup;
  taskManager: TaskManagerSetupContract;
  taskRunnerFactory: TaskRunnerFactory;
  actionsConfigUtils: ActionsConfigurationUtilities;
  licenseState: ILicenseState;
  inMemoryConnectors: InMemoryConnector[];
}

interface ListOpts {
  featureId?: string;
  exposeValidation?: boolean;
  sandboxCapableOnly?: boolean;
}

export class ActionTypeRegistry {
  private readonly taskManager: TaskManagerSetupContract;
  private readonly actionTypes: Map<string, ActionType> = new Map();
  private readonly actionTypeVersions: Map<string, Map<string, ActionType>> = new Map();
  private readonly unbuildableSpecVersions: Map<string, Set<string>> = new Map();
  private readonly taskRunnerFactory: TaskRunnerFactory;
  private readonly actionsConfigUtils: ActionsConfigurationUtilities;
  private readonly licenseState: ILicenseState;
  private readonly inMemoryConnectors: InMemoryConnector[];
  private readonly licensing: LicensingPluginSetup;

  constructor(constructorParams: ActionTypeRegistryOpts) {
    this.taskManager = constructorParams.taskManager;
    this.taskRunnerFactory = constructorParams.taskRunnerFactory;
    this.actionsConfigUtils = constructorParams.actionsConfigUtils;
    this.licenseState = constructorParams.licenseState;
    this.inMemoryConnectors = constructorParams.inMemoryConnectors;
    this.licensing = constructorParams.licensing;
  }

  /**
   * Returns if the action type registry has the given action type registered
   */
  public has(id: string) {
    return this.actionTypes.has(id);
  }

  /**
   * Throws error if action type is not enabled.
   */
  public ensureActionTypeEnabled(id: string) {
    this.actionsConfigUtils.ensureActionTypeEnabled(id);
    // Important to happen last because the function will notify of feature usage at the
    // same time and it shouldn't notify when the action type isn't enabled
    this.licenseState.ensureLicenseForActionType(this.get(id));
  }

  /**
   * Returns true if action type is enabled in the config and a valid license is used.
   */
  public isActionTypeEnabled(
    id: string,
    options: { notifyUsage: boolean } = { notifyUsage: false }
  ) {
    return (
      this.actionsConfigUtils.isActionTypeEnabled(id) &&
      this.licenseState.isLicenseValidForActionType(this.get(id), options).isValid === true
    );
  }

  /**
   * Returns true if action type is enabled or preconfigured.
   * An action type can be disabled but used with a preconfigured action.
   * This does not apply to system actions as those can be disabled.
   */
  public isActionExecutable(
    actionId: string,
    actionTypeId: string,
    options: { notifyUsage: boolean } = { notifyUsage: false }
  ) {
    const validLicense = this.licenseState.isLicenseValidForActionType(
      this.get(actionTypeId),
      options
    ).isValid;
    if (validLicense === false) return false;

    const actionTypeEnabled = this.isActionTypeEnabled(actionTypeId, options);
    const inMemoryConnector = this.inMemoryConnectors.find(
      (connector) => connector.id === actionId
    );

    return (
      actionTypeEnabled ||
      (!actionTypeEnabled &&
        (inMemoryConnector?.isPreconfigured === true || inMemoryConnector?.isSystemAction === true))
    );
  }

  /**
   * Returns true if the action type is a system action type
   */
  public isSystemActionType = (actionTypeId: string): boolean =>
    Boolean(this.actionTypes.get(actionTypeId)?.isSystemActionType);

  /**
   * Returns true if the action type is defined by a connector spec
   */
  public isSpecActionType = (actionTypeId: string): boolean =>
    this.actionTypes.get(actionTypeId)?.source === ACTION_TYPE_SOURCES.spec;

  /**
   * Returns true if the connector type has a sub-feature type defined
   */
  public hasSubFeature = (actionTypeId: string): boolean =>
    Boolean(this.actionTypes.get(actionTypeId)?.subFeature);

  /**
   * Returns the kibana privileges
   */
  public getActionKibanaPrivileges<Params extends ActionTypeParams = ActionTypeParams>(
    actionTypeId: string,
    params?: Params,
    source?: ActionExecutionSourceType
  ): string[] {
    const actionType = this.actionTypes.get(actionTypeId);

    if (!actionType?.isSystemActionType && !actionType?.subFeature) {
      return [];
    }
    return actionType?.getKibanaPrivileges?.({ params, source }) ?? [];
  }

  /**
   * Registers an action type or adds spec versions to an existing spec-backed type.
   */
  public register<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(actionType: ActionType<Config, Secrets, Params, ExecutorResultData>) {
    const registeredActionType = this.actionTypes.get(actionType.id);
    const hasVersionedSpecs =
      registeredActionType?.specs !== undefined && registeredActionType?.specs?.size > 0;

    const { specs } = actionType;

    // A versioned type owns its versions via `registerNewVersion` and is never overwritten by `register`.
    if (
      registeredActionType &&
      (this.actionTypeVersions.has(actionType.id) || !hasVersionedSpecs || !specs?.size)
    ) {
      throw new Error(
        i18n.translate(
          'xpack.actions.actionTypeRegistry.register.duplicateActionTypeErrorMessage',
          {
            defaultMessage: 'Action type "{id}" is already registered.',
            values: {
              id: actionType.id,
            },
          }
        )
      );
    }

    if (registeredActionType && specs) {
      for (const version of specs.keys()) {
        if (registeredActionType.specs?.has(version)) {
          throw new Error(
            i18n.translate(
              'xpack.actions.actionTypeRegistry.register.duplicateSpecVersionErrorMessage',
              {
                defaultMessage:
                  'Skipping catalog connector "{id}" version "{version}": type is already registered.',
                values: { id: actionType.id, version },
              }
            )
          );
        }
      }
    }

    const typedActionType = actionType as unknown as ActionType;
    this.validateActionType(typedActionType);

    const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
      actionTypeId: actionType.id,
      actionTypeMaxAttempts: actionType.maxAttempts,
    });

    // Runs before any state change, so a throw here leaves the type unregistered.
    this.registerLicenseUsage(typedActionType);

    this.actionTypes.set(actionType.id, {
      ...actionType,
      ...(specs && { specs: new Map([...(registeredActionType?.specs ?? []), ...specs]) }),
    } as unknown as ActionType);

    // Skip task type registration for new connectors without execute/params or for already registered connectors
    if (!registeredActionType) {
      this.registerTaskDefinition(typedActionType, maxAttempts);
    }
  }

  /**
   * Registers a `major.minor.patch` definition version for a connector type.
   * The registry keeps 1 entry per `major.minor` pin: the highest registered patch.
   * Adding a patch that is not higher than the registered one is a no-op.
   */
  public registerNewVersion<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(actionType: ActionType<Config, Secrets, Params, ExecutorResultData>, version: string): void {
    const { id } = actionType;
    if (!actionType.spec) {
      throw new Error(`Spec version "${version}" of connector type "${id}" has no spec.`);
    }
    const pin = toSpecVersionPin(version);
    if (!pin) {
      throw new Error(
        `Spec version "${version}" of connector type "${id}" is not "major.minor.patch".`
      );
    }

    const existingVersions = this.actionTypeVersions.get(id);
    if (this.actionTypes.has(id) && !existingVersions) {
      throw new Error(
        i18n.translate(
          'xpack.actions.actionTypeRegistry.register.duplicateActionTypeErrorMessage',
          {
            defaultMessage: 'Action type "{id}" is already registered.',
            values: { id },
          }
        )
      );
    }

    const registeredPatch = existingVersions?.get(pin)?.spec?.metadata.specVersion;
    if (registeredPatch && compareDefinitionVersions(version, registeredPatch) <= 0) {
      return;
    }

    if (existingVersions) {
      for (const existing of existingVersions.values()) {
        if (
          Boolean(existing.executor) !== Boolean(actionType.executor) ||
          Boolean(existing.validate.params) !== Boolean(actionType.validate.params)
        ) {
          throw new Error(
            `Spec version "${version}" of connector type "${id}" must match the other versions: all have an executor and params validator, or none do.`
          );
        }
        if (existing.minimumLicenseRequired !== actionType.minimumLicenseRequired) {
          throw new Error(
            `Spec version "${version}" of connector type "${id}" requires "${actionType.minimumLicenseRequired}" license, which does not match the registered "${existing.minimumLicenseRequired}" license.`
          );
        }
      }
    }

    // Stamp the definition version so the executor can record which spec version ran.
    const stampedSpec: ConnectorSpec = {
      ...actionType.spec,
      metadata: { ...actionType.spec.metadata, specVersion: version },
    };
    const typedActionType = { ...actionType, spec: stampedSpec } as unknown as ActionType;
    this.validateActionType(typedActionType);

    if (!existingVersions) {
      const maxAttempts = this.actionsConfigUtils.getMaxAttempts({
        actionTypeId: id,
        actionTypeMaxAttempts: actionType.maxAttempts,
      });

      // Runs before any state change, so a throw here leaves the type unregistered.
      this.registerLicenseUsage(typedActionType);

      const specs = new Map<string, ConnectorSpec>([[pin, stampedSpec]]);
      const versionEntry = { ...typedActionType, specs };
      this.actionTypeVersions.set(id, new Map([[pin, versionEntry]]));
      this.actionTypes.set(id, versionEntry);
      this.registerTaskDefinition(typedActionType, maxAttempts);
      return;
    }

    const existingSummary = this.actionTypes.get(id)!;
    const specs = existingSummary.specs!;
    specs.set(pin, stampedSpec);
    existingVersions.set(pin, { ...typedActionType, specs });

    const defaultVersion = findDefaultSpecVersion(specs) ?? pin;
    const defaultType = existingVersions.get(defaultVersion)!;
    this.actionTypes.set(id, {
      ...defaultType,
      name: existingSummary.name,
      description: existingSummary.description,
      minimumLicenseRequired: existingSummary.minimumLicenseRequired,
      supportedFeatureIds: existingSummary.supportedFeatureIds,
      isExperimental: existingSummary.isExperimental,
      source: existingSummary.source,
      specs,
    });
  }

  /**
   * Returns true when the id was registered through `registerNewVersion`.
   */
  public isVersioned(id: string): boolean {
    return this.actionTypeVersions.has(id);
  }

  /**
   * Returns true when the given definition version, or a higher patch of its pin, is loaded.
   */
  public hasVersion(id: string, version: string): boolean {
    const pin = toSpecVersionPin(version);
    if (!pin) return false;

    const registeredPatch = this.actionTypeVersions.get(id)?.get(pin)?.spec?.metadata.specVersion;
    return (
      registeredPatch !== undefined && compareDefinitionVersions(registeredPatch, version) >= 0
    );
  }

  /**
   * Records a stored definition version that this node could not build.
   * A built patch of the same pin that is equal or higher wins over a mark.
   */
  public markUnbuildableVersion(id: string, version: string): void {
    let marked = this.unbuildableSpecVersions.get(id);
    if (!marked) {
      marked = new Set();
      this.unbuildableSpecVersions.set(id, marked);
    }
    marked.add(version);
  }

  /**
   * Returns an action type (or the requested `major.minor` pin for a versioned type), throws if unavailable.
   * A pin resolves to its highest built patch. When a higher patch of the pin could not be built,
   * it throws `cannot_build` with that patch instead of using a lower one.
   * When `version` is omitted, returns the registered entry (newest 1.y if loaded), unless
   * `requireMajorOne` is set, which throws `not_loaded` when no 1.y version is loaded and applies the
   * same rule to the newest 1.y.
   */
  public get<
    Config extends ActionTypeConfig = ActionTypeConfig,
    Secrets extends ActionTypeSecrets = ActionTypeSecrets,
    Params extends ActionTypeParams = ActionTypeParams,
    ExecutorResultData = void,
  >(
    id: string,
    version?: string,
    options?: { requireMajorOne?: boolean }
  ): ActionType<Config, Secrets, Params, ExecutorResultData> {
    if (!this.has(id)) {
      const unbuildableVersion =
        version !== undefined ? this.findHighestUnbuildableVersion(id, version) : undefined;
      if (unbuildableVersion) {
        throw new SpecVersionUnavailableError({
          reason: 'cannot_build',
          actionTypeId: id,
          specVersion: unbuildableVersion,
        });
      }
      throw Boom.badRequest(
        i18n.translate('xpack.actions.actionTypeRegistry.get.missingActionTypeErrorMessage', {
          defaultMessage: 'Action type "{id}" is not registered.',
          values: { id },
        })
      );
    }

    const registered = this.actionTypes.get(id)!;
    const versions = this.actionTypeVersions.get(id);
    if (!versions) {
      return registered as ActionType<Config, Secrets, Params, ExecutorResultData>;
    }

    if (version !== undefined) {
      if (!isExactSpecVersion(version)) {
        throw new SpecVersionUnavailableError({
          reason: 'invalid_version',
          actionTypeId: id,
          specVersion: version,
        });
      }
      return this.getPinnedVersion(id, version, versions) as ActionType<
        Config,
        Secrets,
        Params,
        ExecutorResultData
      >;
    }

    if (options?.requireMajorOne) {
      const latestV1 = findSpecVersion(registered.specs, DEFAULT_CONNECTOR_SPEC_VERSION);
      if (!latestV1) {
        throw new SpecVersionUnavailableError({
          reason: 'not_loaded',
          actionTypeId: id,
          specVersion: DEFAULT_CONNECTOR_SPEC_VERSION,
        });
      }
      return this.getPinnedVersion(id, latestV1, versions) as ActionType<
        Config,
        Secrets,
        Params,
        ExecutorResultData
      >;
    }

    return registered as ActionType<Config, Secrets, Params, ExecutorResultData>;
  }

  /**
   * The type that runs a `major.minor` pin: the highest built patch. Fails closed with `cannot_build`
   * when a higher patch of the pin could not be built, instead of falling back to a lower patch.
   */
  private getPinnedVersion(id: string, pin: string, versions: Map<string, ActionType>): ActionType {
    const built = versions.get(pin);
    const builtPatch = built?.spec?.metadata.specVersion;
    const unbuildableVersion = this.findHighestUnbuildableVersion(id, pin);

    if (
      unbuildableVersion &&
      (!builtPatch || compareDefinitionVersions(unbuildableVersion, builtPatch) > 0)
    ) {
      throw new SpecVersionUnavailableError({
        reason: 'cannot_build',
        actionTypeId: id,
        specVersion: unbuildableVersion,
      });
    }
    if (!built) {
      throw new SpecVersionUnavailableError({
        reason: 'not_loaded',
        actionTypeId: id,
        specVersion: pin,
      });
    }
    return built;
  }

  /**
   * The highest definition version of the pin that this node could not build, if any.
   */
  private findHighestUnbuildableVersion(id: string, pin: string): string | undefined {
    let highest: string | undefined;
    for (const marked of this.unbuildableSpecVersions.get(id) ?? []) {
      if (toSpecVersionPin(marked) !== pin) continue;
      if (highest === undefined || compareDefinitionVersions(marked, highest) > 0) {
        highest = marked;
      }
    }
    return highest;
  }

  private registerLicenseUsage(actionType: ActionType): void {
    // No need to notify usage on basic action types
    if (actionType.minimumLicenseRequired !== 'basic') {
      this.licensing.featureUsage.register(
        getActionTypeFeatureUsageName(actionType),
        actionType.minimumLicenseRequired
      );
    }
  }

  private registerTaskDefinition(actionType: ActionType, maxAttempts: number): void {
    if (actionType.executor && actionType.validate.params) {
      this.taskManager.registerTaskDefinitions({
        [`actions:${actionType.id}`]: {
          title: actionType.name,
          maxAttempts,
          cost: TaskCost.Tiny,
          taskTypeGroup: TaskTypeGroup.Actions,
          createTaskRunner: (context: RunContext) => this.taskRunnerFactory.create(context),
        },
      });
    }
  }

  private validateActionType(actionType: ActionType): void {
    if (!actionType.supportedFeatureIds || actionType.supportedFeatureIds.length === 0) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.missingSupportedFeatureIds', {
          defaultMessage:
            'At least one "supportedFeatureId" value must be supplied for connector type "{connectorTypeId}".',
          values: {
            connectorTypeId: actionType.id,
          },
        })
      );
    }

    if (actionType.supportedFeatureIds.some((id) => id.length > MAX_FEATURE_ID_LENGTH)) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.featureIdTooLong', {
          defaultMessage:
            'Feature IDs for connector type "{connectorTypeId}" must not exceed {maxLength} characters.',
          values: {
            connectorTypeId: actionType.id,
            maxLength: MAX_FEATURE_ID_LENGTH,
          },
        })
      );
    }

    if (!areValidFeatures(actionType.supportedFeatureIds)) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.invalidConnectorFeatureIds', {
          defaultMessage: 'Invalid feature ids "{ids}" for connector type "{connectorTypeId}".',
          values: {
            connectorTypeId: actionType.id,
            ids: actionType.supportedFeatureIds.join(','),
          },
        })
      );
    }

    if (
      !actionType.isSystemActionType &&
      !actionType.subFeature &&
      actionType.getKibanaPrivileges
    ) {
      throw new Error(
        i18n.translate('xpack.actions.actionTypeRegistry.register.invalidKibanaPrivileges', {
          defaultMessage:
            'Kibana privilege authorization is only supported for system actions and action types that are registered under a sub-feature',
        })
      );
    }
  }

  /**
   * Returns a list of registered action types [{ id, name, enabled }], filtered by featureId if provided.
   */
  public list(
    { featureId, exposeValidation, sandboxCapableOnly }: ListOpts = { exposeValidation: false }
  ): CommonActionType[] {
    return Array.from(this.actionTypes)
      .filter(([_, actionType]) => {
        return featureId ? actionType.supportedFeatureIds.includes(featureId) : true;
      })
      .filter(([_, actionType]) =>
        sandboxCapableOnly ? isSandboxCapableConnectorType(actionType) : true
      )
      .map(([actionTypeId, actionType]) => ({
        id: actionTypeId,
        name: actionType.name,
        minimumLicenseRequired: actionType.minimumLicenseRequired,
        enabled: this.isActionTypeEnabled(actionTypeId),
        enabledInConfig: this.actionsConfigUtils.isActionTypeEnabled(actionTypeId),
        enabledInLicense: !!this.licenseState.isLicenseValidForActionType(actionType).isValid,
        supportedFeatureIds: actionType.supportedFeatureIds,
        isSystemActionType: !!actionType.isSystemActionType,
        source: actionType.source || ACTION_TYPE_SOURCES.stack,
        subFeature: actionType.subFeature,
        ...(exposeValidation === true && actionType.validate.params
          ? {
              validate: {
                params: actionType.validate.params,
              },
            }
          : {}),
        isDeprecated: !!actionType.isDeprecated,
        allowMultipleSystemActions: actionType.allowMultipleSystemActions,
        description: actionType.description,
        isExperimental: actionType.isExperimental,
        isTestable: Boolean(actionType.isTestable),
      }))
      .map((type) => {
        const spec = this.getDefaultSpec(type.id);
        return spec ? { ...type, specSummary: serializeSpecSummary({ spec, type }) } : type;
      });
  }

  /**
   * Returns the actions configuration utilities
   */
  public getUtils(): ActionsConfigurationUtilities {
    return this.actionsConfigUtils;
  }

  public getAllTypes(): string[] {
    return [...this.list().map(({ id }) => id)];
  }

  isDeprecated(actionTypeId: string): boolean {
    return Boolean(this.actionTypes.get(actionTypeId)?.isDeprecated);
  }

  /**
   * Returns a requested spec version, or the legacy spec / first registered version if omitted.
   */
  public getSpec(id: string, version?: string): ConnectorSpec | undefined {
    const actionType = this.actionTypes.get(id);
    if (version !== undefined) {
      return actionType?.specs?.get(version);
    }

    return actionType?.spec;
  }

  /**
   * The spec served when no version is requested: the default version's spec when the catalog is
   * enabled and the type has versioned specs, otherwise the legacy spec. Matches `getConnectorSpec`.
   */
  private getDefaultSpec(id: string): ConnectorSpec | undefined {
    const actionType = this.actionTypes.get(id);
    const version = this.actionsConfigUtils.isCatalogEnabled()
      ? findSpecVersion(actionType?.specs, DEFAULT_CONNECTOR_SPEC_VERSION)
      : undefined;
    return version ? actionType?.specs?.get(version) : actionType?.spec;
  }
}
