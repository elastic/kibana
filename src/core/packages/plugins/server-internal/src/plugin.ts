/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Container, ContainerModule } from 'inversify';
import { join } from 'path';
import typeDetect from 'type-detect';
import { firstValueFrom, Subject } from 'rxjs';
import { isPromise } from '@kbn/std';
import { isConfigSchema } from '@kbn/config-schema';
import type { Logger } from '@kbn/logging';
import { type PluginOpaqueId, PluginType } from '@kbn/core-base-common';
import type {
  Plugin,
  PluginConfigDescriptor,
  PluginInitializer,
  PluginInitializerContext,
  PluginManifest,
  PrebootPlugin,
} from '@kbn/core-plugins-server';
import type { CorePreboot, CoreSetup, CoreStart } from '@kbn/core-lifecycle-server';
import type { ServiceToken } from '@kbn/core-di';
import { Setup, Start } from '@kbn/core-di';
import { createSetupModule, createStartModule } from '@kbn/core-di-internal';
import type { ModuleGroup } from '@kbn/projects-solutions-groups';
import { runPluginInitialize } from './deferred_init';

const OSS_PATH_REGEX = /[\/|\\]src[\/|\\]plugins[\/|\\]/; // Matches src/plugins directory on POSIX and Windows
const XPACK_PATH_REGEX = /[\/|\\]x-pack[\/|\\]plugins[\/|\\]/; // Matches x-pack/plugins directory on POSIX and Windows

interface PluginDefinition<
  TSetup = unknown,
  TStart = unknown,
  TPluginsSetup extends object = object,
  TPluginsStart extends object = object
> {
  readonly config?: PluginConfigDescriptor;
  readonly module?: ContainerModule;
  readonly plugin?: PluginInitializer<TSetup, TStart, TPluginsSetup, TPluginsStart>;
}

/**
 * Lightweight wrapper around discovered plugin that is responsible for instantiating
 * plugin and dispatching proper context and dependencies into plugin's lifecycle hooks.
 *
 * @internal
 */
export class PluginWrapper<
  TSetup = unknown,
  TStart = unknown,
  TPluginsSetup extends object = object,
  TPluginsStart extends object = object
> {
  public readonly path: string;
  public readonly source: 'oss' | 'x-pack' | 'external';
  public readonly group?: ModuleGroup;
  public readonly manifest: PluginManifest;
  public readonly opaqueId: PluginOpaqueId;
  public readonly name: PluginManifest['id'];
  public readonly configPath: PluginManifest['configPath'];
  public readonly requiredPlugins: PluginManifest['requiredPlugins'];
  public readonly optionalPlugins: PluginManifest['optionalPlugins'];
  public readonly runtimePluginDependencies: PluginManifest['runtimePluginDependencies'];
  public readonly requiredBundles: PluginManifest['requiredBundles'];
  public readonly includesServerPlugin: PluginManifest['server'];
  public readonly includesUiPlugin: PluginManifest['ui'];

  private readonly log: Logger;
  private readonly initializerContext: PluginInitializerContext;
  private readonly initialization: PromiseWithResolvers<void>;

  private definition?: PluginDefinition<TSetup, TStart, TPluginsSetup, TPluginsStart>;
  private instance?:
    | Plugin<TSetup, TStart, TPluginsSetup, TPluginsStart>
    | PrebootPlugin<TSetup, TPluginsSetup>;
  private container?: Container;

  private readonly startDependencies$ = new Subject<
    [CoreStart, TPluginsStart, TStart | undefined]
  >();
  public readonly startDependencies = firstValueFrom(this.startDependencies$);

  constructor(
    public readonly params: {
      readonly path: string;
      readonly group?: ModuleGroup;
      readonly manifest: PluginManifest;
      readonly opaqueId: PluginOpaqueId;
      readonly initializerContext: PluginInitializerContext;
      /** Settles the promise `initializerContext.initialization.initialize()` returns. */
      readonly initialization: PromiseWithResolvers<void>;
    }
  ) {
    this.path = params.path;
    this.source = getPluginSource(params.path);
    this.group = params.group;
    this.manifest = params.manifest;
    this.opaqueId = params.opaqueId;
    this.initializerContext = params.initializerContext;
    this.initialization = params.initialization;
    this.log = params.initializerContext.logger.get();
    this.name = params.manifest.id;
    this.configPath = params.manifest.configPath;
    this.requiredPlugins = params.manifest.requiredPlugins;
    this.optionalPlugins = params.manifest.optionalPlugins;
    this.requiredBundles = params.manifest.requiredBundles;
    this.runtimePluginDependencies = params.manifest.runtimePluginDependencies;
    this.includesServerPlugin = params.manifest.server;
    this.includesUiPlugin = params.manifest.ui;
  }

  public async init() {
    this.log.debug('Initializing plugin');

    this.definition = await this.getPluginDefinition();
    this.instance = await this.createPluginInstance();

    if (!('plugin' in this.definition || 'module' in this.definition)) {
      throw new Error(
        `Plugin "${this.name}" does not export the "plugin" definition or "module" (${this.path}).`
      );
    }
  }

  /**
   * Instantiates plugin and calls `setup` function exposed by the plugin initializer.
   * @param setupContext Context that consists of various core services tailored specifically
   * for the `setup` lifecycle event.
   * @param plugins The dictionary where the key is the dependency name and the value
   * is the contract returned by the dependency's `setup` function.
   */
  public setup(
    setupContext: CoreSetup<TPluginsStart, TStart> | CorePreboot,
    plugins: TPluginsSetup
  ): TSetup | Promise<TSetup> {
    if (!this.definition) {
      throw new Error('The plugin is not initialized. Call the init method first.');
    }

    if (this.instance && this.isPrebootPluginInstance(this.instance)) {
      return this.instance.setup(setupContext as CorePreboot, plugins);
    }

    if (this.definition.module) {
      this.container = (setupContext as CoreSetup).injection.getContainer();
      this.container.load(this.definition.module);
      this.container.load(createSetupModule(this.initializerContext, setupContext, plugins));
    }

    return [
      this.instance?.setup(setupContext as CoreSetup<TPluginsStart, TStart>, plugins),
      this.container?.get(Setup as ServiceToken<TSetup>),
    ].find(Boolean)!;
  }

  /**
   * Calls `start` function exposed by the initialized plugin.
   * @param startContext Context that consists of various core services tailored specifically
   * for the `start` lifecycle event.
   * @param plugins The dictionary where the key is the dependency name and the value
   * is the contract returned by the dependency's `start` function.
   */
  public start(startContext: CoreStart, plugins: TPluginsStart): TStart | Promise<TStart> {
    if (!this.definition) {
      throw new Error(`Plugin "${this.name}" can't be started since it isn't set up.`);
    }

    if (this.instance && this.isPrebootPluginInstance(this.instance)) {
      throw new Error(`Plugin "${this.name}" is a preboot plugin and cannot be started.`);
    }

    this.container?.load(createStartModule(startContext, plugins));
    const contract = [
      this.instance?.start(startContext, plugins),
      this.container?.get(Start as ServiceToken<TStart>),
    ].find(Boolean)!;

    if (isPromise(contract)) {
      return contract.then((resolvedContract) => {
        this.startDependencies$.next([startContext, plugins, resolvedContract]);
        return resolvedContract!;
      });
    }

    this.startDependencies$.next([startContext, plugins, contract]);

    return contract;
  }

  /**
   * Runs the `initialize` function exposed by the plugin instance and settles the plugin's
   * initialization with its outcome. Resolves it right away when the plugin has no `initialize`.
   * @param startContext The same context the plugin's `start` received.
   * @param plugins The same dependency contracts the plugin's `start` received.
   * @param wrapInitialize Wraps the call to the plugin's `initialize`, so core can measure it. It
   * must return the call's outcome unchanged.
   */
  public runInitialize(
    startContext: CoreStart,
    plugins: TPluginsStart,
    wrapInitialize: (run: () => Promise<void>) => Promise<void> = (run) => run()
  ): void {
    const { instance } = this;
    const initialize =
      instance && !this.isPrebootPluginInstance(instance)
        ? instance.initialize?.bind(instance)
        : undefined;

    this.initialization.resolve(
      initialize
        ? runPluginInitialize({
            pluginName: this.name,
            log: this.log,
            initialize: () => wrapInitialize(() => initialize(startContext, plugins)),
          })
        : undefined
    );
  }

  /**
   * Calls optional `stop` function exposed by the plugin initializer.
   */
  public async stop() {
    if (!this.definition) {
      throw new Error(`Plugin "${this.name}" can't be stopped since it isn't set up.`);
    }

    await this.instance?.stop?.();
    await this.container?.unbindAllAsync();
    this.instance = undefined;
    this.container = undefined;
  }

  public async getConfigDescriptor(): Promise<PluginConfigDescriptor | null> {
    if (!this.manifest.server) {
      return null;
    }
    const definition = await this.getPluginDefinition();
    if (!definition.config) {
      this.log.debug(`Plugin "${this.name}" does not export "config" (${this.path}).`);
      return null;
    }

    const { config } = definition;
    if (!isConfigSchema(config.schema)) {
      throw new Error('Configuration schema expected to be an instance of Type');
    }
    return config;
  }

  protected async getPluginDefinition(): Promise<
    PluginDefinition<TSetup, TStart, TPluginsSetup, TPluginsStart>
  > {
    return (await import(join(this.path, 'server'))) ?? {};
  }

  protected async createPluginInstance() {
    if (!this.definition?.plugin) {
      return;
    }

    const { plugin: initializer } = this.definition;
    if (!initializer || typeof initializer !== 'function') {
      throw new Error(`Definition of plugin "${this.name}" should be a function (${this.path}).`);
    }

    const instance = await initializer(this.initializerContext);
    if (!instance || typeof instance !== 'object') {
      throw new Error(
        `Initializer for plugin "${
          this.manifest.id
        }" is expected to return plugin instance, but returned "${typeDetect(instance)}".`
      );
    }

    if (typeof instance.setup !== 'function') {
      throw new Error(`Instance of plugin "${this.name}" does not define "setup" function.`);
    }

    return instance;
  }

  private isPrebootPluginInstance(
    instance: PluginWrapper['instance']
  ): instance is PrebootPlugin<TSetup, TPluginsSetup> {
    return this.manifest.type === PluginType.preboot;
  }
}

function getPluginSource(path: string): 'oss' | 'x-pack' | 'external' {
  if (OSS_PATH_REGEX.test(path)) {
    return 'oss';
  } else if (XPACK_PATH_REGEX.test(path)) {
    return 'x-pack';
  }
  return 'external';
}
