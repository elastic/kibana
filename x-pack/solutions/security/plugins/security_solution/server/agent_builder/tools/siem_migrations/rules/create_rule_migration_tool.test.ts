/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import {
  AttachmentType,
  type TextFileAttachmentData,
  type VersionedAttachment,
} from '@kbn/agent-builder-common/attachments';
import type {
  AttachmentSnapshot,
  AttachmentStateManager,
} from '@kbn/agent-builder-server/attachments';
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
import type { ChatCreateVendor } from '../common/chat_create';
import { createRuleMigrationTool } from './create_rule_migration_tool';

const mockProductFeaturesService = {
  isEnabled: jest.fn().mockReturnValue(true),
} as unknown as ProductFeaturesService;

const ATTACHMENT_ID = 'att-1';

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

const QRADAR_XML =
  '<?xml version="1.0" encoding="UTF-8"?><content><rule name="Suspicious Login"/></content>';

const JSON_FILE_DATA: TextFileAttachmentData = {
  file_id: 'file-1',
  name: 'rules.json',
  mime_type: 'application/json',
  size: 42,
};

const XML_FILE_DATA: TextFileAttachmentData = {
  file_id: 'file-2',
  name: 'rules.xml',
  mime_type: 'application/xml',
  size: 42,
};

const textFileSnapshot = (data: TextFileAttachmentData): AttachmentSnapshot => ({
  id: ATTACHMENT_ID,
  version: 1,
  type: AttachmentType.textFile,
  data: { version: 1, data, created_at: '2026-01-01T00:00:00.000Z', content_hash: 'hash' },
});

const textFileRecord = (): VersionedAttachment => ({
  id: ATTACHMENT_ID,
  type: AttachmentType.textFile,
  versions: [],
  current_version: 1,
  active: true,
});

const mockHttpOk = (body: unknown) => ({
  fetchOptions: {},
  request: new Request('http://localhost/x'),
  response: new Response(null, { status: 200 }),
  body,
});

describe('createRuleMigrationTool', () => {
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

  const tool = createRuleMigrationTool(mockCore, mockLogger, mockProductFeaturesService);

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch = jest.fn();
    const mockCoreStart = setupMockCoreStartServices(mockCore, mockEsClient, mockSecurityStart);
    (mockCoreStart.http.selfClient.asScoped as unknown as jest.Mock).mockReturnValue({
      fetch: mockFetch,
    });

    const context = createToolHandlerContext(mockRequest, mockEsClient, mockLogger);
    mockAttachments = context.attachments as jest.Mocked<AttachmentStateManager>;
    // Default upload: a Sentinel analytics-rules ARM export (JSON).
    mockAttachments.getAttachmentRecord.mockReturnValue(textFileRecord());
    mockAttachments.get.mockReturnValue(textFileSnapshot(JSON_FILE_DATA));
    mockAttachments.readContent.mockResolvedValue(JSON.stringify({ resources: [SCHEDULED_RULE] }));
  });

  const callTool = async (vendor: ChatCreateVendor = 'microsoft-sentinel') =>
    (await tool.handler(
      { name: 'My migration', vendor, attachment_id: ATTACHMENT_ID },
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

    expect(mockAttachments.readContent).toHaveBeenCalledWith(ATTACHMENT_ID, {
      request: mockRequest,
      spaceId: 'default',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      '/internal/siem_migrations/rules',
      expect.objectContaining({ method: 'PUT', body: { name: 'My migration' } })
    );
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      '/internal/siem_migrations/rules/m1/sentinel/rules',
      expect.objectContaining({ method: 'POST', body: { resources: [SCHEDULED_RULE] } })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual({
      migration_id: 'm1',
      name: 'My migration',
      vendor: 'microsoft-sentinel',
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
    mockAttachments.get.mockReturnValue({
      ...textFileSnapshot(JSON_FILE_DATA),
      type: AttachmentType.text,
    });

    const result = await callTool();

    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      `No uploaded file with id ${ATTACHMENT_ID}`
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

  it('should mark the missing resources as unknown when listing them fails', async () => {
    const listError = new Error('Internal Server Error') as Error & { response?: Response };
    listError.name = 'HttpSelfFetchError';
    listError.response = new Response(null, { status: 500 });
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(mockHttpOk({ count: 1 }))
      .mockRejectedValueOnce(listError);

    const result = await callTool();

    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual(
      expect.objectContaining({
        migration_id: 'm1',
        missing_resources: null,
        missing_resources_unknown: true,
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

  it('should create a QRadar migration from an uploaded XML export', async () => {
    mockAttachments.get.mockReturnValue(textFileSnapshot(XML_FILE_DATA));
    mockAttachments.readContent.mockResolvedValue(QRADAR_XML);
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(
        mockHttpOk({ message: 'Successfully imported 3 QRadar rules', count: 3 })
      )
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool('qradar');

    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      '/internal/siem_migrations/rules/m1/qradar/rules',
      expect.objectContaining({ method: 'POST', body: { xml: QRADAR_XML } })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual({
      migration_id: 'm1',
      name: 'My migration',
      vendor: 'qradar',
      rules_count: 3,
      missing_resources: [],
    });
  });

  it('should refuse a JSON file for a QRadar migration without creating anything', async () => {
    // Default upload is rules.json (application/json); the QRadar route expects XML.
    const result = await callTool('qradar');

    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'rules.json is not a QRadar rules export (.xml).'
    );
  });

  it('should refuse an XML file for a Sentinel migration without creating anything', async () => {
    mockAttachments.get.mockReturnValue(textFileSnapshot(XML_FILE_DATA));

    const result = await callTool();

    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toBe(
      'rules.xml is not a Microsoft Sentinel rules export (.json).'
    );
  });

  it("should relay the QRadar route's XML error and roll back", async () => {
    mockAttachments.get.mockReturnValue(textFileSnapshot(XML_FILE_DATA));
    mockAttachments.readContent.mockResolvedValue(QRADAR_XML);
    const addRulesError = new Error('Bad Request') as Error & {
      response?: Response;
      body?: unknown;
    };
    addRulesError.name = 'HttpSelfFetchError';
    addRulesError.response = new Response(null, { status: 400 });
    addRulesError.body = { message: 'No rules found in the provided XML' };
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockRejectedValueOnce(addRulesError)
      .mockResolvedValueOnce(mockHttpOk(undefined));

    const result = await callTool('qradar');

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1',
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect((result.results[0].data as { message: string }).message).toContain(
      'No rules found in the provided XML'
    );
  });

  it('should report missing QRadar reference sets', async () => {
    mockAttachments.get.mockReturnValue(textFileSnapshot(XML_FILE_DATA));
    mockAttachments.readContent.mockResolvedValue(QRADAR_XML);
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ migration_id: 'm1' }))
      .mockResolvedValueOnce(mockHttpOk({ count: 2 }))
      .mockResolvedValueOnce(mockHttpOk([{ name: 'my_reference_set', type: 'lookup' }]));

    const result = await callTool('qradar');

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1/resources/missing',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual(
      expect.objectContaining({
        missing_resources: [{ name: 'my_reference_set', type: 'lookup' }],
      })
    );
  });
});
