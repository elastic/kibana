/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import { AttachmentType, type VersionedAttachment } from '@kbn/agent-builder-common/attachments';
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
import type { ResourceFileKind } from '../common/chat_create';
import { addRuleMigrationResourcesTool } from './add_rule_migration_resources_tool';

const mockProductFeaturesService = {
  isEnabled: jest.fn().mockReturnValue(true),
} as unknown as ProductFeaturesService;

const WATCHLIST_A = JSON.stringify({
  properties: { watchlistAlias: 'BlockedIPs', rawContent: 'ip\n1.2.3.4' },
});
const WATCHLIST_B = JSON.stringify({
  properties: { watchlistAlias: 'TorNodes', rawContent: 'domain\nfoo.com' },
});

const mockHttpOk = (body: unknown) => ({
  fetchOptions: {},
  request: new Request('http://localhost/x'),
  response: new Response(null, { status: 200 }),
  body,
});

const textFileRecord = (id: string): VersionedAttachment => ({
  id,
  type: AttachmentType.textFile,
  versions: [],
  current_version: 1,
  active: true,
});

const textFileSnapshot = (id: string, name: string): AttachmentSnapshot => ({
  id,
  version: 1,
  type: AttachmentType.textFile,
  data: {
    version: 1,
    data: { file_id: `file-${id}`, name, mime_type: 'application/json', size: 42 },
    created_at: '2026-01-01T00:00:00.000Z',
    content_hash: 'hash',
  },
});

const errorMessage = (result: ToolHandlerStandardReturn): string =>
  (result.results[0].data as { message: string }).message;

describe('addRuleMigrationResourcesTool', () => {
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

  const tool = addRuleMigrationResourcesTool(mockCore, mockLogger, mockProductFeaturesService);

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch = jest.fn();
    const mockCoreStart = setupMockCoreStartServices(mockCore, mockEsClient, mockSecurityStart);
    (mockCoreStart.http.selfClient.asScoped as unknown as jest.Mock).mockReturnValue({
      fetch: mockFetch,
    });

    const context = createToolHandlerContext(mockRequest, mockEsClient, mockLogger);
    mockAttachments = context.attachments as jest.Mocked<AttachmentStateManager>;
    mockAttachments.getAttachmentRecord.mockImplementation((id: string) =>
      id === 'att-1' || id === 'att-2' ? textFileRecord(id) : undefined
    );
    mockAttachments.get.mockImplementation((id: string) =>
      id === 'att-1'
        ? textFileSnapshot('att-1', 'watchlist-a.json')
        : id === 'att-2'
        ? textFileSnapshot('att-2', 'watchlist-b.json')
        : undefined
    );
    mockAttachments.readContent.mockImplementation((id: string) =>
      Promise.resolve(id === 'att-1' ? WATCHLIST_A : WATCHLIST_B)
    );
  });

  const callTool = async (
    files: Array<{ kind: ResourceFileKind; attachment_id: string }> = [
      { kind: 'watchlist', attachment_id: 'att-1' },
    ]
  ) =>
    (await tool.handler(
      { migration_id: 'm1', files },
      {
        ...createToolHandlerContext(mockRequest, mockEsClient, mockLogger),
        attachments: mockAttachments,
      }
    )) as ToolHandlerStandardReturn;

  it('should pass every readable file to one upload and report each result', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ vendor: 'microsoft-sentinel', status: 'ready' }))
      .mockResolvedValueOnce(mockHttpOk([{ type: 'lookup', name: 'BlockedIPs' }]))
      .mockResolvedValueOnce(mockHttpOk({}))
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool([
      { kind: 'watchlist', attachment_id: 'att-1' },
      { kind: 'watchlist', attachment_id: 'att-2' },
    ]);

    expect(mockFetch).toHaveBeenNthCalledWith(
      1,
      '/internal/siem_migrations/rules/m1/stats',
      expect.objectContaining({ method: 'GET' })
    );
    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1/resources',
      expect.objectContaining({
        method: 'POST',
        body: [
          { type: 'watchlist', name: 'BlockedIPs', content: WATCHLIST_A },
          { type: 'watchlist', name: 'TorNodes', content: WATCHLIST_B },
        ],
      })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual({
      migration_id: 'm1',
      files: [
        {
          attachment_id: 'att-1',
          file_name: 'watchlist-a.json',
          status: 'added',
          kind: 'watchlist',
          resource_name: 'BlockedIPs',
          matched_missing: true,
        },
        {
          attachment_id: 'att-2',
          file_name: 'watchlist-b.json',
          status: 'added',
          kind: 'watchlist',
          resource_name: 'TorNodes',
          matched_missing: false,
        },
      ],
      missing_resources: [],
    });
  });

  it('should refuse a watchlist for a QRadar migration without uploading anything', async () => {
    mockFetch.mockResolvedValueOnce(mockHttpOk({ vendor: 'qradar', status: 'ready' }));

    const result = await callTool([{ kind: 'watchlist', attachment_id: 'att-1' }]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(errorMessage(result)).toBe(
      '`watchlist` files belong to Microsoft Sentinel migrations; this migration is QRadar.'
    );
  });

  it('should refuse MITRE mappings once the migration has started', async () => {
    mockFetch.mockResolvedValueOnce(mockHttpOk({ vendor: 'qradar', status: 'running' }));

    const result = await callTool([{ kind: 'mitre_mappings', attachment_id: 'att-1' }]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(errorMessage(result)).toBe(
      "MITRE mappings can only be added before the migration's first translation run, as in the UI."
    );
  });

  it('should refuse a migration that has no rules', async () => {
    // The stats route returns 204 No Content when the migration has no rule items.
    mockFetch.mockResolvedValueOnce(mockHttpOk(undefined));

    const result = await callTool([{ kind: 'watchlist', attachment_id: 'att-1' }]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(errorMessage(result)).toBe('This migration has no rules.');
  });

  it('should refuse a Splunk migration', async () => {
    mockFetch.mockResolvedValueOnce(mockHttpOk({ vendor: 'splunk', status: 'ready' }));

    const result = await callTool([{ kind: 'reference_set', attachment_id: 'att-1' }]);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockAttachments.readContent).not.toHaveBeenCalled();
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(errorMessage(result)).toBe(
      'Resources for this migration can only be uploaded in LaunchPad → Manage Automatic Migrations.'
    );
  });

  it('should report an unreadable file and upload the others', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ vendor: 'microsoft-sentinel', status: 'ready' }))
      .mockResolvedValueOnce(mockHttpOk([]))
      .mockResolvedValueOnce(mockHttpOk({}))
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool([
      { kind: 'watchlist', attachment_id: 'att-1' },
      { kind: 'watchlist', attachment_id: 'att-3' },
    ]);

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      '/internal/siem_migrations/rules/m1/resources',
      expect.objectContaining({
        method: 'POST',
        body: [{ type: 'watchlist', name: 'BlockedIPs', content: WATCHLIST_A }],
      })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual(
      expect.objectContaining({
        files: [
          expect.objectContaining({ attachment_id: 'att-1', status: 'added' }),
          {
            attachment_id: 'att-3',
            status: 'failed',
            kind: 'watchlist',
            error: 'No uploaded file with id att-3',
          },
        ],
      })
    );
  });

  it('should return an error when every file fails', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ vendor: 'microsoft-sentinel', status: 'ready' }))
      .mockResolvedValueOnce(mockHttpOk([]))
      .mockResolvedValueOnce(mockHttpOk([]));

    const result = await callTool([
      { kind: 'watchlist', attachment_id: 'att-3' },
      { kind: 'watchlist', attachment_id: 'att-4' },
    ]);

    expect(mockFetch).not.toHaveBeenCalledWith(
      '/internal/siem_migrations/rules/m1/resources',
      expect.objectContaining({ method: 'POST' })
    );
    expect(result.results[0].type).toBe(ToolResultType.error);
    expect(errorMessage(result)).toBe(
      'No resources were added; every file failed:\n' +
        '- att-3: No uploaded file with id att-3\n' +
        '- att-4: No uploaded file with id att-4'
    );
  });

  it('should return the resources still missing', async () => {
    mockFetch
      .mockResolvedValueOnce(mockHttpOk({ vendor: 'microsoft-sentinel', status: 'ready' }))
      .mockResolvedValueOnce(mockHttpOk([{ type: 'lookup', name: 'BlockedIPs' }]))
      .mockResolvedValueOnce(mockHttpOk({}))
      .mockResolvedValueOnce(mockHttpOk([{ type: 'lookup', name: 'OtherWatchlist' }]));

    const result = await callTool([{ kind: 'watchlist', attachment_id: 'att-1' }]);

    expect(mockFetch).toHaveBeenNthCalledWith(
      4,
      '/internal/siem_migrations/rules/m1/resources/missing',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result.results[0].type).toBe(ToolResultType.other);
    expect(result.results[0].data).toEqual(
      expect.objectContaining({
        missing_resources: [{ type: 'lookup', name: 'OtherWatchlist' }],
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
    expect(errorMessage(result)).toContain('Automatic Migration: All');
  });
});
