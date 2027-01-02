/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackageRegistryClient, PackageRegistryPluginSetup } from './types';

const createClientMock = (): jest.Mocked<PackageRegistryClient> => ({
  location: 'https://epr.elastic.co',
  listVersions: jest.fn(),
  openPackage: jest.fn(),
  getPackage: jest.fn(),
  verifyPackageSignature: jest.fn(),
});

const createSetupContractMock = (): jest.Mocked<PackageRegistryPluginSetup> => ({
  location: 'https://epr.elastic.co',
  createClient: jest.fn(createClientMock),
});

export const packageRegistryPluginMock = {
  createClient: createClientMock,
  createSetupContract: createSetupContractMock,
  createStartContract: createSetupContractMock,
};
