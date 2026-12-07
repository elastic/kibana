/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRegistryClient } from '../registry_client';
import type { PackageRegistryClient, RegistryReader } from '../types';

/** The plugin's client, reading through `read` and trusting `armoredPublicKey`. */
export const createTestRegistryClient = ({
  read,
  armoredPublicKey,
  registryUrl = 'http://registry.test',
  kibanaVersion = '9.5.0',
}: {
  read: RegistryReader;
  armoredPublicKey: string;
  registryUrl?: string;
  kibanaVersion?: string;
}): PackageRegistryClient =>
  createRegistryClient({
    registryUrl,
    kibanaVersion,
    isAirGapped: false,
    read,
    readPublicKey: async () => armoredPublicKey,
  });
