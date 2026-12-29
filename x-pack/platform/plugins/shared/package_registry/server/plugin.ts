/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { readFile } from 'fs/promises';
import type { Plugin, PluginInitializerContext } from '@kbn/core/server';
import { REGISTRY_BACKENDS } from './backends';
import type { PackageRegistryConfig } from './config';
import { createHttpReader } from './http_reader';
import { createRegistryClient } from './registry_client';
import type {
  CreateClientOptions,
  PackageRegistryPluginSetup,
  PackageRegistryPluginStart,
  RegistryReader,
} from './types';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

const refuseRead: RegistryReader = async () => {
  throw new Error('No request is sent: xpack.packageRegistry.isAirGapped is true');
};

// Read at start, so that a wrong path stops Kibana, not each request later.
const readCertificateAuthorities = (paths: string | string[] = []): string[] =>
  [paths].flat().map((path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch (error) {
      throw new Error(
        `Unable to read the certificate authority at ${path} (xpack.packageRegistry.ssl.certificateAuthorities): ${error.code ?? error.message}`
      );
    }
  });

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
    const config = initializerContext.config.get();
    const { backend, proxyUrl, ssl, gpgKeyPath, isAirGapped } = config;
    const createBackend = REGISTRY_BACKENDS[backend];
    const kibanaVersion = initializerContext.env.packageInfo.version;
    const allowUnverified = initializerContext.env.mode.dev;
    const defaultRead = createHttpReader({
      proxyUrl,
      tls: {
        certificateAuthorities: readCertificateAuthorities(ssl.certificateAuthorities),
        verificationMode: ssl.verificationMode,
      },
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxResponseBytes: MAX_RESPONSE_BYTES,
    });
    const readPublicKey = () => readGpgKey(gpgKeyPath);
    const createClient = ({ read = defaultRead }: CreateClientOptions = {}) =>
      createRegistryClient({
        backend: createBackend(config, {
          kibanaVersion,
          // Air-gapped applies to every reader, the default one and one a consumer passes.
          read: isAirGapped ? refuseRead : read,
          readPublicKey,
          maxPackageBytes: MAX_RESPONSE_BYTES,
        }),
        kibanaVersion,
        readPublicKey,
        allowUnverified,
      });
    this.contract = { location: createClient().location, createClient };
  }

  public setup(): PackageRegistryPluginSetup {
    return this.contract;
  }

  public start(): PackageRegistryPluginStart {
    return this.contract;
  }

  public stop() {}
}
