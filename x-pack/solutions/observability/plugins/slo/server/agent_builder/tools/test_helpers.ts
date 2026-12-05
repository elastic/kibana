/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { SloClient } from '../../client';
import type { SloToolDeps } from './types';

export const createSloClientMock = (): jest.Mocked<SloClient> => ({
  getSummaryIndices: jest.fn(),
  getGroupedStats: jest.fn(),
  findSlos: jest.fn(),
  getSlo: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  getDefinition: jest.fn(),
  findDefinitions: jest.fn(),
});

export const createSloToolDeps = (sloClient: SloClient): SloToolDeps => ({
  getSloClient: jest.fn().mockResolvedValue(sloClient),
  getLicensing: jest.fn().mockResolvedValue(licensingMock.createStart()),
  logger: loggingSystemMock.createLogger(),
});

export const createToolHandlerContext = () => agentBuilderMocks.tools.createHandlerContext();
