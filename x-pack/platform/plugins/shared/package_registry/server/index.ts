/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/server';
import type { PackageRegistryConfig } from './config';

export { config } from './config';
export type {
  BackendPackage,
  CreateClientOptions,
  GetPackageOptions,
  ListVersionsOptions,
  OpenedPackage,
  OpenPackageOptions,
  PackageRegistryClient,
  PackageRegistryPluginSetup,
  PackageRegistryPluginStart,
  PackageVerification,
  PackageVerificationPolicy,
  RegistryPackage,
  RegistryBackend,
  RegistryBackendRuntime,
  RegistryBackendFactory,
  RegistryPackageVersion,
  RegistryReader,
  RegistryRequestOptions,
  SignatureCheck,
} from './types';

export async function plugin(initializerContext: PluginInitializerContext<PackageRegistryConfig>) {
  const { PackageRegistryPlugin } = await import('./plugin');
  return new PackageRegistryPlugin(initializerContext);
}
