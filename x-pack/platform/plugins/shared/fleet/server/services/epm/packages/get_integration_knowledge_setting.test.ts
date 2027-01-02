/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';

import { getSettings } from '../../settings';
import { appContextService } from '../../app_context';

import { getIntegrationKnowledgeSetting } from './get_integration_knowledge_setting';

jest.mock('../../settings');

jest.mock('../../app_context');

describe('getIntegrationKnowledgeSetting', () => {
  const mockSoClient = {} as jest.Mocked<SavedObjectsClientContract>;

  beforeEach(() => {
    jest.resetAllMocks();
    (appContextService.getConfig as jest.Mock).mockReturnValue({});
  });

  it('should return true if no config is set and no user setting', async () => {
    (getSettings as jest.Mock).mockResolvedValue({});

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(true);
  });

  it('should return false if config is disabled and no user setting', async () => {
    (appContextService.getConfig as jest.Mock).mockReturnValue({
      experimentalFeatures: {
        integrationKnowledge: false,
      },
    });
    (getSettings as jest.Mock).mockResolvedValue({});

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(false);
  });

  it('should return false if config is not set and user setting is disabled', async () => {
    (getSettings as jest.Mock).mockResolvedValue({
      integration_knowledge_enabled: false,
    });

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(false);
  });

  it('should return false if top-level installIntegrationsKnowledge is false and user setting is enabled', async () => {
    (appContextService.getConfig as jest.Mock).mockReturnValue({
      installIntegrationsKnowledge: false,
    });
    (getSettings as jest.Mock).mockResolvedValue({
      integration_knowledge_enabled: true,
    });

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(false);
  });

  it('should return true if top-level installIntegrationsKnowledge is true and user setting is enabled', async () => {
    (appContextService.getConfig as jest.Mock).mockReturnValue({
      installIntegrationsKnowledge: true,
    });
    (getSettings as jest.Mock).mockResolvedValue({
      integration_knowledge_enabled: true,
    });

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(true);
  });

  it('should return false if config is disabled and user setting is enabled', async () => {
    (appContextService.getConfig as jest.Mock).mockReturnValue({
      experimentalFeatures: {
        integrationKnowledge: false,
      },
    });
    (getSettings as jest.Mock).mockResolvedValue({
      integration_knowledge_enabled: true,
    });

    const result = await getIntegrationKnowledgeSetting(mockSoClient);
    expect(result).toBe(false);
  });
});
