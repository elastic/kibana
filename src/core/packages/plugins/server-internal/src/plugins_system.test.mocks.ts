/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createRuntimePluginContractResolverMock } from '@kbn/core-plugins-common/mocks';

export const mockCreatePluginPrebootSetupContext = jest.fn();
export const mockCreatePluginSetupContext = jest.fn();
export const mockCreatePluginStartContext = jest.fn();

jest.mock('./plugin_context', () => ({
  createPluginPrebootSetupContext: mockCreatePluginPrebootSetupContext,
  createPluginSetupContext: mockCreatePluginSetupContext,
  createPluginStartContext: mockCreatePluginStartContext,
}));

export const runtimeResolverMock = createRuntimePluginContractResolverMock();

jest.doMock('@kbn/core-plugins-common/internal', () => {
  return {
    RuntimePluginContractResolver: jest.fn().mockImplementation(() => runtimeResolverMock),
  };
});
