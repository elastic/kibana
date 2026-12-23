/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudIacProvisionerPluginSetup, CloudIacProvisionerPluginStart } from './types';

const createSetupMock = (): jest.Mocked<CloudIacProvisionerPluginSetup> => ({
  isConfigured: jest.fn().mockReturnValue(true),
});

const createStartMock = (): jest.Mocked<CloudIacProvisionerPluginStart> => ({
  isConfigured: jest.fn().mockReturnValue(true),
  renderTemplate: jest.fn(),
});

export const cloudIacProvisionerMock = {
  createSetup: createSetupMock,
  createStart: createStartMock,
};
