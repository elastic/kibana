/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import type { Plugin, PluginInitializerContext } from '@kbn/core/server';
import { REGISTRY_BACKENDS } from './backends';
import type { PackageRegistryConfig } from './config';
import { createHttpReader } from './http_reader';
import { redactUrl } from './redact_url';
import { createRegistryClient } from './registry_client';
import type { PackageRegistryPluginSetup, PackageRegistryPluginStart } from './types';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

const readGpgKey = async (path: string): Promise<string> => {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(
      `Unable to read the GPG key that checks package signatures at ${path} (xpack.packageRegistry.gpgKeyPath): ${error.code ?? error.message}`
    );
  }
};

export class PackageRegistryPlugin implements Plugin<
  PackageRegistryPluginSetup,
  PackageRegistryPluginStart
> {
  private readonly contract: PackageRegistryPluginSetup;

  constructor(initializerContext: PluginInitializerContext<PackageRegistryConfig>) {
    const { backend, registryUrl, proxyUrl, gpgKeyPath, isAirGapped } =
      initializerContext.config.get();
    const createBackend = REGISTRY_BACKENDS[backend];
    const kibanaVersion = initializerContext.env.packageInfo.version;
    const defaultRead = createHttpReader({
      proxyUrl,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxResponseBytes: MAX_RESPONSE_BYTES,
    });
    this.contract = {
      registryUrl: redactUrl(registryUrl),
      createClient: ({ read = defaultRead } = {}) => {
        const readPublicKey = () => readGpgKey(gpgKeyPath);
        return createRegistryClient({
          backend: createBackend({ registryUrl, kibanaVersion, read, readPublicKey }),
          registryUrl,
          kibanaVersion,
          isAirGapped,
          readPublicKey,
        });
      },
    };
  }

  public setup(): PackageRegistryPluginSetup {
    return this.contract;
  }

  public start(): PackageRegistryPluginStart {
    return this.contract;
  }

  public stop() {}
}
