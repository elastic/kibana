/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import type { CoreContext } from '@kbn/core-base-server-internal';
import type { PluginName } from '@kbn/core-base-common';

/**
 * Kibana Preboot Service allows to control the boot flow of Kibana. Preboot plugins can use it to hold the boot until certain condition is met.
 *
 * @example
 * A plugin can supply a `Promise` to a `holdSetupUntilResolved` method to signal Kibana to initialize and start `standard` plugins only after this
 * `Promise` is resolved. If `Promise` is rejected, Kibana will shut down.
 * ```ts
 * core.preboot.holdSetupUntilResolved('Just waiting for 5 seconds',
 *   new Promise((resolve) => {
 *     setTimeout(resolve, 5000);
 *   })
 * );
 * ```
 *
 * If the supplied `Promise` resolves to an object with the `shouldReloadConfig` property set to `true`, Kibana will also reload its configuration from disk.
 * ```ts
 * let completeSetup: (result: { shouldReloadConfig: boolean }) => void;
 * core.preboot.holdSetupUntilResolved('Just waiting for 5 seconds before reloading configuration',
 *   new Promise<{ shouldReloadConfig: boolean }>((resolve) => {
 *     setTimeout(() => resolve({ shouldReloadConfig: true }), 5000);
 *   })
 * );
 * ```
 * @public
 */
export interface PrebootServicePreboot {
  /**
   * Indicates whether Kibana is currently on hold and cannot proceed to `setup` yet.
   */
  readonly isSetupOnHold: () => boolean;

  /**
   * Registers a `Promise` as a precondition before Kibana can proceed to `setup`. This method can be invoked multiple
   * times and from multiple `preboot` plugins. Kibana will proceed to `setup` only when all registered `Promises`
   * instances are resolved, or it will shut down if any of them is rejected.
   * @param reason A string that explains the reason why this promise should hold `setup`. It's supposed to be a human
   * readable string that will be recorded in the logs or standard output.
   * @param promise A `Promise` that should resolved before Kibana can proceed to `setup`.
   */
  readonly holdSetupUntilResolved: (
    reason: string,
    promise: Promise<{ shouldReloadConfig: boolean } | undefined>
  ) => void;
}

/** @internal */
export interface InternalPrebootServicePreboot {
  /**
   * Indicates whether Kibana is currently on hold and cannot proceed to `setup` yet.
   */
  readonly isSetupOnHold: () => boolean;

  /**
   * Registers a `Promise` as a precondition before Kibana can proceed to `setup`. This method can be invoked multiple
   * times and from multiple `preboot` plugins. Kibana will proceed to `setup` only when all registered `Promise` are
   * resolved, or it will shut down if any of them are rejected.
   * @param pluginName Name of the plugin that needs to hold `setup`.
   * @param reason A string that explains the reason why this promise should hold `setup`. It's supposed to be a human
   * readable string that will be recorded in the logs or standard output.
   * @param promise A `Promise` that should resolved before Kibana can proceed to `setup`.
   */
  readonly holdSetupUntilResolved: (
    pluginName: PluginName,
    reason: string,
    promise: Promise<{ shouldReloadConfig: boolean } | undefined>
  ) => void;

  /**
   * Returns a `Promise` that is resolved only when all `Promise` instances registered with {@link holdSetupUntilResolved}
   * are resolved, or rejected if any of them are rejected. If the supplied `Promise` resolves to an object with the
   * `shouldReloadConfig` property set to `true`, it indicates that Kibana configuration might have changed and Kibana
   * needs to reload it from the disk.
   */
  readonly waitUntilCanSetup: () => Promise<{ shouldReloadConfig: boolean }>;
}

/** @internal */
export class PrebootService {
  private readonly promiseList: Array<Promise<{ shouldReloadConfig: boolean } | undefined>> = [];
  private waitUntilCanSetupPromise?: Promise<{ shouldReloadConfig: boolean }>;
  private isSetupOnHold = false;
  private readonly log: Logger;

  constructor(private readonly core: CoreContext) {
    this.log = this.core.logger.get('preboot');
  }

  public preboot(): InternalPrebootServicePreboot {
    return {
      isSetupOnHold: () => this.isSetupOnHold,
      holdSetupUntilResolved: (pluginName, reason, promise) => {
        if (this.waitUntilCanSetupPromise) {
          throw new Error('Cannot hold boot at this stage.');
        }

        this.log.info(`"${pluginName}" plugin is holding setup: ${reason}`);

        this.isSetupOnHold = true;

        this.promiseList.push(promise);
      },
      waitUntilCanSetup: () => {
        if (!this.waitUntilCanSetupPromise) {
          this.waitUntilCanSetupPromise = Promise.all(this.promiseList)
            .then((results) => ({
              shouldReloadConfig: results.some((result) => result?.shouldReloadConfig),
            }))
            .catch((err) => {
              this.log.error(err);
              throw err;
            })
            .finally(() => (this.isSetupOnHold = false));
        }

        return this.waitUntilCanSetupPromise;
      },
    };
  }

  public stop() {
    this.isSetupOnHold = false;
    this.promiseList.length = 0;
    this.waitUntilCanSetupPromise = undefined;
  }
}
