/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionTypeRegistryContract } from './types';

const createActionTypeRegistryMock = () => {
  const mocked: jest.Mocked<ActionTypeRegistryContract> = {
    has: jest.fn(),
    register: jest.fn(),
    registerNewVersion: jest.fn(),
    markUnbuildableVersion: jest.fn(),
    isVersioned: jest.fn().mockReturnValue(false),
    hasVersion: jest.fn().mockReturnValue(false),
    getVersions: jest.fn().mockReturnValue([]),
    get: jest.fn(),
    list: jest.fn(),
    getAllTypes: jest.fn(),
    ensureActionTypeEnabled: jest.fn(),
    isActionTypeEnabled: jest.fn(),
    isActionExecutable: jest.fn(),
    isSystemActionType: jest.fn(),
    getUtils: jest.fn(),
    getActionKibanaPrivileges: jest.fn(),
    hasSubFeature: jest.fn(),
    isDeprecated: jest.fn(),
    getSpec: jest.fn(),
    isSpecActionType: jest.fn().mockReturnValue(false),
  };
  return mocked;
};

export const actionTypeRegistryMock = {
  create: createActionTypeRegistryMock,
};
