/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import { AttachmentType, type VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { SIEM_MIGRATIONS_API_ACTION_ALL } from '@kbn/security-solution-features/actions';
import { RULES_API_READ } from '@kbn/security-solution-features/constants';
import {
  createToolTestMocks,
  createToolHandlerContext,
  setupMockCoreStartServices,
} from '../../../__mocks__/test_helpers';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import type { SentinelArmResource } from '../../../../../common/siem_migrations/model/vendor/rules/sentinel.gen';
import { createSentinelRuleMigrationTool } from './create_sentinel_rule_migration_tool';

const mockProductFeaturesService = {
  isEnabled: jest.fn().mockReturnValue(true),
} as unknown as ProductFeaturesService;

const SCHEDULED_RULE: SentinelArmResource = {
  name: 'rule-guid',
  type: 'Microsoft.SecurityInsights/alertRules',
  kind: 'Scheduled',
  properties: {
    displayName: 'Suspicious Login Activity',
    query: 'SecurityEvent | where EventID == 4625',
    severity: 'Medium',
  },
};

const mockHttpOk = (body: unknown) => ({
  fetchOptions: {},
  request: new Request('http://localhost/x'),
  response: new Response(null, { status: 200 }),
  body,
});

describe('createSentinelRuleMigrationTool', () => {
  const {
    mockCore,
    mockLogger,
    mockEsClient,
    mockSecurityStart,
    mockCheckPrivileges,
    mockRequest,
  } = createToolTestMocks();
  let mockFetch: jest.Mock;
  let mockAttachments: jest.Mocked<AttachmentStateManager>;

  const tool = createSentinelRuleMigrationTool(mockCore, mockLogger, mockProductFeaturesService);

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch = jest.fn();
    const mockCoreStart = setupMockCoreStartServices(mockCore, mockEsClient, mockSecurityStart);
    (mockCoreStart.http.selfClient.asScoped as unknown as jest.Mock).mockReturnValue({
      fetch: mockFetch,
    });

    const context = createToolHandlerContext(mockRequest, mockEsClient, mockLogger);
    mockAttachments = context.attachments as jest.Mocked<AttachmentStateManager>;
    // The tool only reads `record.type`; the rest of the record is irrelevant to these tests.
    mockAttachments.getAttachmentRecord.mockReturnValue({
      type: AttachmentType.textFile,
    } as VersionedAttachment);
    mockAttachments.readContent.mockResolvedValue(JSON.stringify({ resources: [SCHEDULED_RULE] }));
  });

  const callTool = async () =>
    (await tool.handler(
      { name: 'My Sentinel migration', attachment_id: 'att-1' },
      {
        ...createToolHandlerContext(mockRequest, mockEsClient, mockLogger),
        attachments: mockAttachments,
      }
    )) as ToolHandlerStandardReturn;

  it('should create a migration from the uploaded file', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(
        mockHttpOk({ message: 'Successfully imported 1 Microsoft Sentinel rule', count: 1 })
      )
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool();

    expect(mockAttachments.readContent).toHaveBeenCalledWith('att-1', {
      request: mockRequest,
      spaceId: 'default',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      '/internal/siem_migrations/rules',
      expect.objectContaining({ method: 'PUT', body: { name: 'My Sentinel migration' } })
    );
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      '/internal/siem_migrations/rules/m1/sentinel/rules',
      expect.objectContaining({ method: 'POST', body: { resources: [SCHEDULED_RULE] } })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual({
      migration_id: 'm1',
      name: 'My Sentinel migration',
      rules_count: 1,
      missing_resources: [],
    });
  });

  it('should accept a bare resources array', async () => {
    mockAttachments.readContent.mockResolvedValue(JSON.stringify([SCHEDULED_RULE]));
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(mockHttpOk({ count: 1 }))
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool();

    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      '/internal/siem_migrations/rules/m1/sentinel/rules',
      expect.objectContaining({ body: { resources: [SCHEDULED_RULE] } })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
  });

  it('should not create a migration for invalid JSON', async () => {
    mockAttachments.readContent.mockResolvedValue('this is not json {');

    const result = await callTool();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'The file does not contain valid JSON'
    );
  });

  it('should not create a migration when the file has no resources array', async () => {
    mockAttachments.readContent.mockResolvedValue(JSON.stringify({ notResources: true }));

    const result = await callTool();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'The file does not contain valid Sentinel rules. Rules file must conform to ARM templates exported by Sentinel'
    );
  });

  it("should relay the route's validation error and roll back", async () => {
    const addRulesError = new Error('Bad Request') as Error & {
      response?: Response;
      body?: unknown;
    };
    addRulesError.name = 'HttpSelfFetchError';
    addRulesError.response = new Response(null, { status: 400 });
    addRulesError.body = {
      message: 'No Scheduled or NRT rules found in the provided JSON export',
    };
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockRejectedValueOnce(addRulesError)
      .mockResolvedValueOnce(mockHttpOk(undefined));

    const result = await callTool();

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1',
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toContain(
      'No Scheduled or NRT rules found in the provided JSON export'
    );
  });

  it('should refuse an attachment id that is not an uploaded file', async () => {
    // The tool only reads `record.type`; the rest of the record is irrelevant to these tests.
    mockAttachments.getAttachmentRecord.mockReturnValue({
      type: AttachmentType.text,
    } as VersionedAttachment);

    const result = await callTool();

    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'No uploaded file with id att-1'
    );
  });

  it('should report missing watchlists', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(mockHttpOk({ count: 1 }))
      .mockResolvedValueOnce(mockHttpOk([{ name: 'my_watchlist', type: 'lookup' }]));

    const result = await callTool();

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1/resources/missing',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual(
      expect.objectContaining({
        missing_resources: [{ name: 'my_watchlist', type: 'lookup' }],
      })
    );
  });

  it('should refuse without the migration ALL privilege', async () => {
    mockCheckPrivileges.mockResolvedValueOnce({ hasAllRequested: false });

    const result = await callTool();

    expect(mockSecurityStart.authz.actions.api.get).toHaveBeenCalledWith(
      SIEM_MIGRATIONS_API_ACTION_ALL
    );
    expect(mockSecurityStart.authz.actions.api.get).toHaveBeenCalledWith(RULES_API_READ);
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toContain(
      'Automatic Migration: All'
    );
  });

  it('should not create a migration when the export has no rules', async () => {
    mockAttachments.readContent.mockResolvedValue(JSON.stringify({ resources: [] }));

    const result = await callTool();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'Can not create a migration without rules'
    );
  });
});
