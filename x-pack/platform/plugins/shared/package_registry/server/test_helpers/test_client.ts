/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createEprBackend } from '../backends/epr/epr_backend';
import { config } from '../config';
import { createRegistryClient } from '../registry_client';
import type { PackageRegistryClient, RegistryReader } from '../types';

/** The plugin's client for EPR, reading through `read` and trusting `armoredPublicKey`. */
export const createTestRegistryClient = ({
  read,
  armoredPublicKey,
  registryUrl = 'http://registry.test',
  kibanaVersion = '9.5.0',
  allowUnverified = true,
}: {
  read: RegistryReader;
  armoredPublicKey: string;
  registryUrl?: string;
  kibanaVersion?: string;
  /** As in dev mode by default, so tests can use the `optional` policy. */
  allowUnverified?: boolean;
}): PackageRegistryClient => {
  const readPublicKey = async () => armoredPublicKey;
  return createRegistryClient({
    backend: createEprBackend(config.schema.validate({ registryUrl }), {
      kibanaVersion,
      read,
      readPublicKey,
      maxPackageBytes: 10 * 1024 * 1024,
    }),
    kibanaVersion,
    readPublicKey,
    allowUnverified,
  });
};
