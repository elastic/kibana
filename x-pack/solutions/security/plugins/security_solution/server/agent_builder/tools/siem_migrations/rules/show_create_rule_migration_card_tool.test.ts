/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import {
  createToolTestMocks,
  createToolHandlerContext,
  setupMockCoreStartServices,
} from '../../../__mocks__/test_helpers';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { SecurityAgentBuilderAttachments } from '../../../../../common/constants';
import { showCreateRuleMigrationCardTool } from './show_create_rule_migration_card_tool';

const mockProductFeaturesService = {
  isEnabled: jest.fn().mockReturnValue(true),
} as unknown as ProductFeaturesService;

const CARD_ID = 'b7c1c2f0-1111-4222-8333-444455556666';
const card = (overrides: Record<string, unknown> = {}) => ({
  id: CARD_ID,
  type: SecurityAgentBuilderAttachments.createRuleMigration,
  current_version: 1,
  ...overrides,
});

describe('showCreateRuleMigrationCardTool', () => {
  const {
    mockCore,
    mockLogger,
    mockEsClient,
    mockSecurityStart,
    mockCheckPrivileges,
    mockRequest,
  } = createToolTestMocks();
  const tool = showCreateRuleMigrationCardTool(mockCore, mockLogger, mockProductFeaturesService);

  const createContext = (activeAttachments: unknown[] = []) => {
    const context = createToolHandlerContext(mockRequest, mockEsClient, mockLogger);
    (context.attachments.getActive as jest.Mock).mockReturnValue(activeAttachments);
    (context.attachments.add as jest.Mock).mockResolvedValue(card());
    return context;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setupMockCoreStartServices(mockCore, mockEsClient, mockSecurityStart);
  });

  it('should add a create rule migration card when the conversation has none', async () => {
    const context = createContext();
    await tool.handler({}, context);
    expect(context.attachments.add).toHaveBeenCalledWith(
      expect.objectContaining({ type: SecurityAgentBuilderAttachments.createRuleMigration, data: {} })
    );
  });

  it('should return a ready-made render tag for the card', async () => {
    const result = (await tool.handler({}, createContext())) as ToolHandlerStandardReturn;
    expect(result.results[0]).toEqual(
      expect.objectContaining({
        type: ToolResultType.other,
        data: { renderTag: `<render_attachment id="${CARD_ID}" version="1" />` },
      })
    );
  });

  it('should reuse the card the user has not created a migration from yet', async () => {
    const context = createContext([card({ id: 'unlinked-card', current_version: 2 })]);
    const result = (await tool.handler({}, context)) as ToolHandlerStandardReturn;
    expect(context.attachments.add).not.toHaveBeenCalled();
    expect(result.results[0].data).toEqual({
      renderTag: '<render_attachment id="unlinked-card" version="2" />',
    });
  });

  it('should add a new card when every existing card already created a migration', async () => {
    const context = createContext([card({ id: 'linked-card', origin: 'migration-1' })]);
    await tool.handler({}, context);
    expect(context.attachments.add).toHaveBeenCalled();
  });

  it('should not show the card when the user lacks Automatic Migration privileges', async () => {
    mockCheckPrivileges.mockResolvedValueOnce({ hasAllRequested: false });
    const context = createContext();
    const result = (await tool.handler({}, context)) as ToolHandlerStandardReturn;
    expect(context.attachments.add).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
  });
});
