/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getConnectorSpec } from '../../..';
import { SophosCentral } from './sophos_central';
import {
  ListAlertsInputSchema,
  GetAlertInputSchema,
  ActOnAlertInputSchema,
  ActOnAlertsBulkInputSchema,
  ListEndpointsInputSchema,
  GetEndpointInputSchema,
  IsolateEndpointInputSchema,
  DeisolateEndpointInputSchema,
  ScanEndpointInputSchema,
  GetTamperProtectionInputSchema,
  UpdateTamperProtectionInputSchema,
  ListBlockedItemsInputSchema,
  AddBlockedItemInputSchema,
  AddAllowedItemInputSchema,
  DeleteBlockedItemInputSchema,
  ListDetectionsInputSchema,
} from './types';
import type { AuthTypeDef } from '../../connector_spec';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TENANT_ID = '3f4e5a6b-7c8d-9e0f-a1b2-c3d4e5f60718';
const DATA_REGION = 'https://api-us01.central.sophos.com';
const ENDPOINT_ID = 'aaaabbbb-cccc-dddd-eeee-ffffaaaabbbb';
const ALERT_ID = '11112222-3333-4444-5555-666677778888';
const GLOBAL_API_URL = 'https://api.central.sophos.com';
const RUN_ID = '99998888-7777-6666-5555-444433332222';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

/** Builds a fresh mock client. Each test gets its own to avoid cross-test pollution. */
const makeClient = () => ({
  get: jest.fn(),
  post: jest.fn(),
  patch: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
  request: jest.fn(),
});

type MockClient = ReturnType<typeof makeClient>;

/** Primes `client.get` to answer the whoami probe that every `request()` call makes. */
const stubWhoami = (client: MockClient) => {
  client.get.mockResolvedValue({
    data: {
      id: TENANT_ID,
      idType: 'tenant',
      apiHosts: { dataRegion: DATA_REGION },
    },
  });
};

const makeCtx = (client: MockClient) => ({
  client,
  config: {},
  secrets: {},
  log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() },
});

const isAuthTypeDef = (t: string | AuthTypeDef): t is AuthTypeDef => typeof t === 'object';

beforeEach(() => {
  jest.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Metadata and registration
// ---------------------------------------------------------------------------

describe('SophosCentral metadata', () => {
  it('is discoverable via getConnectorSpec', () => {
    expect(getConnectorSpec('.sophos_central')).toBe(SophosCentral);
  });

  it('has the correct id and display name', () => {
    expect(SophosCentral.metadata.id).toBe('.sophos_central');
    expect(SophosCentral.metadata.displayName).toBe('Sophos Central');
  });

  it('requires enterprise licence', () => {
    expect(SophosCentral.metadata.minimumLicense).toBe('enterprise');
  });

  it('supports agentBuilder', () => {
    expect(SophosCentral.metadata.supportedFeatureIds).toContain('agentBuilder');
  });

  it('enables the test handler', () => {
    expect(SophosCentral.test.enabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

describe('SophosCentral auth', () => {
  it('uses oauth_client_credentials', () => {
    const types = (SophosCentral.auth?.types ?? []).filter(isAuthTypeDef);
    expect(types.some((t) => t.type === 'oauth_client_credentials')).toBe(true);
  });

  it('defaults tokenUrl to the Sophos identity service', () => {
    const oauthType = (SophosCentral.auth?.types ?? [])
      .filter(isAuthTypeDef)
      .find((t) => t.type === 'oauth_client_credentials');
    expect(oauthType?.defaults?.tokenUrl).toBe('https://id.sophos.com/api/v2/oauth2/token');
  });

  it('hides tokenUrl and scope in the UI', () => {
    const oauthType = (SophosCentral.auth?.types ?? [])
      .filter(isAuthTypeDef)
      .find((t) => t.type === 'oauth_client_credentials');
    expect(oauthType?.overrides?.meta?.tokenUrl?.hidden).toBe(true);
    expect(oauthType?.overrides?.meta?.scope?.hidden).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// All isTool actions have a valid scope
// ---------------------------------------------------------------------------

describe('action scopes', () => {
  it('every isTool action has a read, write, or destroy scope', () => {
    for (const [name, action] of Object.entries(SophosCentral.actions)) {
      if (action.isTool) {
        expect({ name, scope: action.scope }).toHaveProperty('scope');
        expect(['read', 'write', 'destroy']).toContain(action.scope);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Input schema validation
// ---------------------------------------------------------------------------

describe('input schemas', () => {
  describe('ListAlertsInputSchema', () => {
    it('accepts an empty object', () => {
      expect(ListAlertsInputSchema.safeParse({}).success).toBe(true);
    });

    it('accepts severity array with valid enum values', () => {
      expect(ListAlertsInputSchema.safeParse({ severity: ['high', 'medium'] }).success).toBe(true);
    });

    it('rejects severity with invalid enum value', () => {
      expect(ListAlertsInputSchema.safeParse({ severity: ['critical'] }).success).toBe(false);
    });

    it('rejects pageSize above 100', () => {
      expect(ListAlertsInputSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    });
  });

  describe('GetAlertInputSchema', () => {
    it('requires a valid UUID alertId', () => {
      expect(GetAlertInputSchema.safeParse({ alertId: ALERT_ID }).success).toBe(true);
      expect(GetAlertInputSchema.safeParse({ alertId: 'not-a-uuid' }).success).toBe(false);
      expect(GetAlertInputSchema.safeParse({}).success).toBe(false);
    });
  });

  describe('ActOnAlertInputSchema', () => {
    it('accepts a valid alertId and action', () => {
      expect(
        ActOnAlertInputSchema.safeParse({ alertId: ALERT_ID, action: 'acknowledge' }).success
      ).toBe(true);
    });

    it('rejects an unknown action', () => {
      expect(
        ActOnAlertInputSchema.safeParse({ alertId: ALERT_ID, action: 'deleteAlert' }).success
      ).toBe(false);
    });

    it('rejects authPua (excluded because it relaxes tenant protection)', () => {
      expect(
        ActOnAlertInputSchema.safeParse({ alertId: ALERT_ID, action: 'authPua' }).success
      ).toBe(false);
    });

    it('rejects message over 1000 chars', () => {
      expect(
        ActOnAlertInputSchema.safeParse({
          alertId: ALERT_ID,
          action: 'acknowledge',
          message: 'x'.repeat(1001),
        }).success
      ).toBe(false);
    });
  });

  describe('ActOnAlertsBulkInputSchema', () => {
    it('requires at least one ID', () => {
      expect(ActOnAlertsBulkInputSchema.safeParse({ ids: [], action: 'acknowledge' }).success).toBe(
        false
      );
    });

    it('rejects more than 100 IDs', () => {
      expect(
        ActOnAlertsBulkInputSchema.safeParse({
          ids: new Array(101).fill(ALERT_ID),
          action: 'acknowledge',
        }).success
      ).toBe(false);
    });

    it('accepts 1-100 valid UUIDs', () => {
      expect(
        ActOnAlertsBulkInputSchema.safeParse({ ids: [ALERT_ID], action: 'clearThreat' }).success
      ).toBe(true);
    });
  });

  describe('ListEndpointsInputSchema', () => {
    it('accepts an empty object', () => {
      expect(ListEndpointsInputSchema.safeParse({}).success).toBe(true);
    });

    it('accepts valid isolationStatus values', () => {
      expect(ListEndpointsInputSchema.safeParse({ isolationStatus: 'isolated' }).success).toBe(
        true
      );
      expect(ListEndpointsInputSchema.safeParse({ isolationStatus: 'notIsolated' }).success).toBe(
        true
      );
    });

    it('rejects an unknown isolationStatus', () => {
      expect(ListEndpointsInputSchema.safeParse({ isolationStatus: 'unknown' }).success).toBe(
        false
      );
    });

    it('accepts valid healthStatus enum values', () => {
      expect(ListEndpointsInputSchema.safeParse({ healthStatus: ['bad', 'good'] }).success).toBe(
        true
      );
    });

    it('rejects invalid healthStatus enum value', () => {
      expect(ListEndpointsInputSchema.safeParse({ healthStatus: ['critical'] }).success).toBe(
        false
      );
    });

    it('rejects pageSize above 100', () => {
      expect(ListEndpointsInputSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    });
  });

  describe('GetEndpointInputSchema', () => {
    it('requires a valid UUID endpointId', () => {
      expect(GetEndpointInputSchema.safeParse({ endpointId: ENDPOINT_ID }).success).toBe(true);
      expect(GetEndpointInputSchema.safeParse({ endpointId: 'bad' }).success).toBe(false);
    });
  });

  describe('IsolateEndpointInputSchema', () => {
    it('requires at least one UUID', () => {
      expect(IsolateEndpointInputSchema.safeParse({ ids: [] }).success).toBe(false);
      expect(IsolateEndpointInputSchema.safeParse({ ids: [ENDPOINT_ID] }).success).toBe(true);
    });

    it('rejects more than 500 IDs', () => {
      expect(
        IsolateEndpointInputSchema.safeParse({ ids: new Array(501).fill(ENDPOINT_ID) }).success
      ).toBe(false);
    });

    it('rejects comment over 400 chars', () => {
      expect(
        IsolateEndpointInputSchema.safeParse({
          ids: [ENDPOINT_ID],
          comment: 'x'.repeat(401),
        }).success
      ).toBe(false);
    });
  });

  describe('DeisolateEndpointInputSchema', () => {
    it('requires at least one UUID', () => {
      expect(DeisolateEndpointInputSchema.safeParse({ ids: [ENDPOINT_ID] }).success).toBe(true);
      expect(DeisolateEndpointInputSchema.safeParse({ ids: [] }).success).toBe(false);
    });
  });

  describe('ScanEndpointInputSchema', () => {
    it('requires at least one UUID', () => {
      expect(ScanEndpointInputSchema.safeParse({ ids: [ENDPOINT_ID] }).success).toBe(true);
      expect(ScanEndpointInputSchema.safeParse({ ids: [] }).success).toBe(false);
    });
  });

  describe('GetTamperProtectionInputSchema', () => {
    it('requires a valid UUID endpointId', () => {
      expect(GetTamperProtectionInputSchema.safeParse({ endpointId: ENDPOINT_ID }).success).toBe(
        true
      );
    });
  });

  describe('UpdateTamperProtectionInputSchema', () => {
    it('requires endpointId and enabled', () => {
      expect(
        UpdateTamperProtectionInputSchema.safeParse({
          endpointId: ENDPOINT_ID,
          enabled: false,
        }).success
      ).toBe(true);
    });

    it('rejects missing enabled field', () => {
      expect(UpdateTamperProtectionInputSchema.safeParse({ endpointId: ENDPOINT_ID }).success).toBe(
        false
      );
    });
  });

  describe('ListBlockedItemsInputSchema', () => {
    it('accepts an empty object', () => {
      expect(ListBlockedItemsInputSchema.safeParse({}).success).toBe(true);
    });

    it('rejects pageSize above 100', () => {
      expect(ListBlockedItemsInputSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    });
  });

  describe('AddBlockedItemInputSchema', () => {
    it('accepts a valid SHA-256 hex string with required comment', () => {
      expect(
        AddBlockedItemInputSchema.safeParse({ sha256: 'a'.repeat(64), comment: 'test' }).success
      ).toBe(true);
    });

    it('rejects input without required comment', () => {
      expect(AddBlockedItemInputSchema.safeParse({ sha256: 'a'.repeat(64) }).success).toBe(false);
    });

    it('rejects a non-64-char string', () => {
      expect(AddBlockedItemInputSchema.safeParse({ sha256: 'abc', comment: 'test' }).success).toBe(
        false
      );
    });

    it('rejects non-hex characters', () => {
      expect(
        AddBlockedItemInputSchema.safeParse({ sha256: 'z'.repeat(64), comment: 'test' }).success
      ).toBe(false);
    });
  });

  describe('AddAllowedItemInputSchema', () => {
    it('accepts valid type, properties, and required comment', () => {
      expect(
        AddAllowedItemInputSchema.safeParse({
          type: 'sha256',
          properties: { sha256: 'a'.repeat(64) },
          comment: 'test comment',
        }).success
      ).toBe(true);
    });

    it('rejects input without required comment', () => {
      expect(
        AddAllowedItemInputSchema.safeParse({
          type: 'path',
          properties: { path: '/usr/bin/example' },
        }).success
      ).toBe(false);
    });

    it('rejects an unknown type', () => {
      expect(
        AddAllowedItemInputSchema.safeParse({
          type: 'md5',
          properties: { md5: 'abc' },
          comment: 'test',
        }).success
      ).toBe(false);
    });
  });

  describe('DeleteBlockedItemInputSchema', () => {
    it('requires blockedItemId to be a UUID, as Sophos declares it', () => {
      expect(
        DeleteBlockedItemInputSchema.safeParse({
          blockedItemId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b',
        }).success
      ).toBe(true);
      expect(DeleteBlockedItemInputSchema.safeParse({ blockedItemId: 'item-123' }).success).toBe(
        false
      );
      expect(DeleteBlockedItemInputSchema.safeParse({ blockedItemId: '' }).success).toBe(false);
    });
  });

  describe('ListDetectionsInputSchema', () => {
    it('accepts an empty object', () => {
      expect(ListDetectionsInputSchema.safeParse({}).success).toBe(true);
    });

    it('rejects pageSize above 1000', () => {
      expect(ListDetectionsInputSchema.safeParse({ pageSize: 1001 }).success).toBe(false);
    });

    it('accepts a valid UUID runId', () => {
      expect(ListDetectionsInputSchema.safeParse({ runId: RUN_ID }).success).toBe(true);
    });

    it('rejects a non-UUID runId', () => {
      expect(ListDetectionsInputSchema.safeParse({ runId: 'not-a-uuid' }).success).toBe(false);
    });

    it('rejects a runId with path traversal', () => {
      expect(ListDetectionsInputSchema.safeParse({ runId: '../../../etc/passwd' }).success).toBe(
        false
      );
    });

    it('accepts severity as integer array (0-10)', () => {
      expect(ListDetectionsInputSchema.safeParse({ severity: [0, 5, 10] }).success).toBe(true);
    });

    it('rejects severity above 10', () => {
      expect(ListDetectionsInputSchema.safeParse({ severity: [11] }).success).toBe(false);
    });

    it('accepts valid detection type enum', () => {
      expect(ListDetectionsInputSchema.safeParse({ type: ['process', 'threat'] }).success).toBe(
        true
      );
    });

    it('rejects invalid detection type', () => {
      expect(ListDetectionsInputSchema.safeParse({ type: ['malware'] }).success).toBe(false);
    });

    it('accepts valid detection category enum', () => {
      expect(
        ListDetectionsInputSchema.safeParse({ category: ['endpoint', 'network'] }).success
      ).toBe(true);
    });

    it('rejects invalid detection category', () => {
      expect(ListDetectionsInputSchema.safeParse({ category: ['server'] }).success).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Test handler (whoami connectivity check)
// ---------------------------------------------------------------------------

describe('test handler', () => {
  it('calls GET whoami/v1 and returns ok + tenantId + dataRegion on success', async () => {
    const client = makeClient();
    stubWhoami(client);
    const ctx = makeCtx(client);

    const result = await SophosCentral.test.handler(ctx as never);

    expect(client.get).toHaveBeenCalledWith(
      `${GLOBAL_API_URL}/whoami/v1`,
      expect.objectContaining({ timeout: 10_000 })
    );
    expect(result).toEqual({ tenantId: TENANT_ID, dataRegion: DATA_REGION });
  });

  it('wraps whoami errors in a readable message', async () => {
    const client = makeClient();
    client.get.mockRejectedValue(
      Object.assign(new Error('Unauthorized'), {
        response: { status: 401, data: { message: 'Invalid credentials' } },
      })
    );
    const ctx = makeCtx(client);

    await expect(SophosCentral.test.handler(ctx as never)).rejects.toThrow();
  });

  it('throws when whoami response is missing tenantId', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({ data: { id: '', apiHosts: { dataRegion: DATA_REGION } } });
    const ctx = makeCtx(client);

    await expect(SophosCentral.test.handler(ctx as never)).rejects.toThrow(
      'Sophos Central connection test failed'
    );
  });

  it('throws when whoami returns non-tenant idType', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: {
        id: TENANT_ID,
        idType: 'partner',
        apiHosts: { dataRegion: DATA_REGION },
      },
    });
    const ctx = makeCtx(client);

    await expect(SophosCentral.test.handler(ctx as never)).rejects.toThrow(
      'tenant-level credentials'
    );
  });

  it('throws when whoami returns no idType', async () => {
    // A response with no idType field must be rejected — only "tenant" is accepted.
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, apiHosts: { dataRegion: DATA_REGION } }, // idType absent
    });
    const ctx = makeCtx(client);

    await expect(SophosCentral.test.handler(ctx as never)).rejects.toThrow(
      'tenant-level credentials'
    );
  });

  it('throws when whoami returns an unexpected regional URL', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: {
        id: TENANT_ID,
        idType: 'tenant',
        apiHosts: { dataRegion: 'https://evil.example.com' },
      },
    });
    const ctx = makeCtx(client);

    await expect(SophosCentral.test.handler(ctx as never)).rejects.toThrow(
      'unexpected regional URL'
    );
  });
});

// ---------------------------------------------------------------------------
// Handler: listAlerts
// ---------------------------------------------------------------------------

describe('listAlerts', () => {
  it('calls GET /common/v1/alerts with X-Tenant-ID header', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: { items: [{ id: ALERT_ID }], pages: { nextKey: 'token' } },
    });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.listAlerts.handler(ctx as never, {});

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/common/v1/alerts`,
        headers: { 'X-Tenant-ID': TENANT_ID },
      })
    );
    expect(result).toEqual({ items: [{ id: ALERT_ID }], pages: { nextKey: 'token' } });
  });

  it('passes severity, product, and pagination params', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.listAlerts.handler(ctx as never, {
      severity: ['high'],
      pageSize: 50,
      pageFromKey: 'cursor-abc',
    });

    const config = client.request.mock.calls[0][0];
    expect(config.params).toMatchObject({
      severity: 'high',
      pageSize: 50,
      pageFromKey: 'cursor-abc',
    });
  });

  it('comma-joins array params (Sophos style:form, explode:false)', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.listAlerts.handler(ctx as never, {
      severity: ['high', 'medium'],
      product: ['endpoint', 'server'],
    });

    const config = client.request.mock.calls[0][0];
    // Sophos uses OpenAPI style:form, explode:false — arrays must be
    // comma-joined (severity=high,medium), not repeated or bracketed keys.
    expect(config.params.severity).toBe('high,medium');
    expect(config.params.product).toBe('endpoint,server');
  });
});

// ---------------------------------------------------------------------------
// Handler: getAlert
// ---------------------------------------------------------------------------

describe('getAlert', () => {
  it('calls GET /common/v1/alerts/:alertId', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { id: ALERT_ID, severity: 'high' } });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.getAlert.handler(ctx as never, {
      alertId: ALERT_ID,
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/common/v1/alerts/${ALERT_ID}`,
      })
    );
    expect(result).toEqual({ id: ALERT_ID, severity: 'high' });
  });

  it('filters authPua from allowedActions so agents cannot authorise PUA', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: {
        id: ALERT_ID,
        severity: 'high',
        allowedActions: ['acknowledge', 'authPua', 'clearThreat'],
      },
    });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.getAlert.handler(ctx as never, {
      alertId: ALERT_ID,
    });

    expect((result as Record<string, unknown>).allowedActions).toEqual([
      'acknowledge',
      'clearThreat',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Handler: actOnAlert
// ---------------------------------------------------------------------------

describe('actOnAlert', () => {
  it('POSTs to /common/v1/alerts/:alertId/actions', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { action: 'acknowledge', result: 'success' } });
    const ctx = makeCtx(client);

    await SophosCentral.actions.actOnAlert.handler(ctx as never, {
      alertId: ALERT_ID,
      action: 'acknowledge',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/common/v1/alerts/${ALERT_ID}/actions`,
        data: { action: 'acknowledge' },
      })
    );
  });

  it('includes message in body when provided', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.actOnAlert.handler(ctx as never, {
      alertId: ALERT_ID,
      action: 'acknowledge',
      message: 'Closing as benign',
    });

    const config = client.request.mock.calls[0][0];
    expect(config.data.message).toBe('Closing as benign');
  });
});

// ---------------------------------------------------------------------------
// Handler: actOnAlertsBulk — partial failure
// ---------------------------------------------------------------------------

describe('actOnAlertsBulk', () => {
  const ALERT_ID_2 = '22223333-4444-5555-6666-777788889999';

  it('iterates over all IDs and returns acceptedCount + failureCount, forwarding result', async () => {
    const client = makeClient();
    // whoami is resolved once before the loop
    stubWhoami(client);
    client.request
      .mockResolvedValueOnce({ data: { status: 'completed', result: 'success' } }) // ALERT_ID succeeds
      .mockRejectedValueOnce(
        Object.assign(new Error('Not Found'), { response: { status: 404, data: {} } })
      ); // ALERT_ID_2 fails
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.actOnAlertsBulk.handler(ctx as never, {
      ids: [ALERT_ID, ALERT_ID_2],
      action: 'acknowledge',
    });

    expect(result.acceptedCount).toBe(1);
    expect(result.failureCount).toBe(1);
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toMatchObject({
      alertId: ALERT_ID,
      status: 'completed',
      result: 'success',
    });
    expect(result.results[1]).toMatchObject({ alertId: ALERT_ID_2, status: 'failed' });
  });

  it('returns all acceptedCount when no failures occur', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.actOnAlertsBulk.handler(ctx as never, {
      ids: [ALERT_ID, ALERT_ID_2],
      action: 'clearThreat',
    });

    expect(result.acceptedCount).toBe(2);
    expect(result.failureCount).toBe(0);
  });

  it('surfaces the Sophos action status so agents do not report remediation prematurely', async () => {
    // Sophos returns HTTP 201 with status "requested" or "started" when the action is accepted
    // but not yet complete. The handler must forward that status rather than substituting
    // a generic "success" label that would cause the agent to report remediation too early.
    const client = makeClient();
    stubWhoami(client);
    client.request
      .mockResolvedValueOnce({ data: { status: 'requested' } }) // action queued, not done yet
      .mockResolvedValueOnce({ data: { status: 'started' } }); // action in progress
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.actOnAlertsBulk.handler(ctx as never, {
      ids: [ALERT_ID, ALERT_ID_2],
      action: 'clearThreat',
    });

    expect(result.results[0]).toMatchObject({ alertId: ALERT_ID, status: 'requested' });
    expect(result.results[1]).toMatchObject({ alertId: ALERT_ID_2, status: 'started' });
  });

  it('preserves a non-success result from a completed action and still counts it toward acceptedCount', async () => {
    // A completed action with result "notNeeded" means Sophos finished processing but no
    // remediation occurred (e.g. the threat was already gone). The handler must not rewrite
    // the result to "success" — doing so would make an unneeded action indistinguishable from
    // actual remediation. The action is still HTTP 2xx so it counts toward acceptedCount.
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValueOnce({ data: { status: 'completed', result: 'notNeeded' } });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.actOnAlertsBulk.handler(ctx as never, {
      ids: [ALERT_ID],
      action: 'cleanVirus',
    });

    expect(result.acceptedCount).toBe(1);
    expect(result.failureCount).toBe(0);
    expect(result.results[0]).toMatchObject({
      alertId: ALERT_ID,
      status: 'completed',
      result: 'notNeeded',
    });
  });
});

// ---------------------------------------------------------------------------
// Handler: listEndpoints
// ---------------------------------------------------------------------------

describe('listEndpoints', () => {
  it('calls GET /endpoint/v1/endpoints with tenant header', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: { items: [{ id: ENDPOINT_ID }], pages: { nextKey: null } },
    });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.listEndpoints.handler(ctx as never, {
      isolationStatus: 'notIsolated',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/endpoint/v1/endpoints`,
        headers: { 'X-Tenant-ID': TENANT_ID },
      })
    );
    expect(result).toEqual({ items: [{ id: ENDPOINT_ID }], pages: { nextKey: null } });
  });
});

// ---------------------------------------------------------------------------
// Handler: getEndpoint
// ---------------------------------------------------------------------------

describe('getEndpoint', () => {
  it('calls GET /endpoint/v1/endpoints/:endpointId', async () => {
    const endpointData = { id: ENDPOINT_ID, hostname: 'web-01', health: { overall: 'good' } };
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: endpointData });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.getEndpoint.handler(ctx as never, {
      endpointId: ENDPOINT_ID,
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${DATA_REGION}/endpoint/v1/endpoints/${ENDPOINT_ID}`,
      })
    );
    expect(result).toEqual(endpointData);
  });
});

// ---------------------------------------------------------------------------
// Handler: isolateEndpoint
// ---------------------------------------------------------------------------

describe('isolateEndpoint', () => {
  it('POSTs to /endpoint/v1/endpoints/isolation with enabled:true', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { items: [{ id: ENDPOINT_ID }] } });
    const ctx = makeCtx(client);

    await SophosCentral.actions.isolateEndpoint.handler(ctx as never, {
      ids: [ENDPOINT_ID],
      comment: 'Incident INC-999',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/endpoint/v1/endpoints/isolation`,
        data: { enabled: true, ids: [ENDPOINT_ID], comment: 'Incident INC-999' },
      })
    );
  });

  it('omits comment when not provided', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.isolateEndpoint.handler(ctx as never, { ids: [ENDPOINT_ID] });

    const config = client.request.mock.calls[0][0];
    expect(config.data).toEqual({ enabled: true, ids: [ENDPOINT_ID] });
    expect(config.data.comment).toBeUndefined();
  });

  it('throws when every endpoint fails (all-errors, no items)', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: {
        errors: [
          { id: ENDPOINT_ID, errorCode: 'DeviceOffline', errorMessage: 'Device is offline' },
        ],
      },
    });
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.isolateEndpoint.handler(ctx as never, { ids: [ENDPOINT_ID] })
    ).rejects.toThrow('Device is offline');
  });
});

// ---------------------------------------------------------------------------
// Handler: deisolateEndpoint
// ---------------------------------------------------------------------------

describe('deisolateEndpoint', () => {
  it('POSTs to /endpoint/v1/endpoints/isolation with enabled:false', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.deisolateEndpoint.handler(ctx as never, { ids: [ENDPOINT_ID] });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ enabled: false, ids: [ENDPOINT_ID] }),
      })
    );
  });
});

// ---------------------------------------------------------------------------
// Handler: scanEndpoint
// ---------------------------------------------------------------------------

describe('scanEndpoint', () => {
  it('POSTs to /endpoint/v1/endpoints/scans with ids and returns items/errors', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { items: [{ id: ENDPOINT_ID }], errors: [] } });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.scanEndpoint.handler(ctx as never, {
      ids: [ENDPOINT_ID],
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/endpoint/v1/endpoints/scans`,
        data: { ids: [ENDPOINT_ID] },
      })
    );
    expect(result).toEqual({ items: [{ id: ENDPOINT_ID }], errors: [] });
  });

  it('throws when all endpoints fail to scan', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: {
        items: [],
        errors: [
          { id: ENDPOINT_ID, errorCode: 'DeviceNotFound', errorMessage: 'Device not found' },
        ],
      },
    });
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.scanEndpoint.handler(ctx as never, { ids: [ENDPOINT_ID] })
    ).rejects.toThrow('Failed to trigger endpoint scan');
  });
});

// ---------------------------------------------------------------------------
// Handler: getTamperProtection
// ---------------------------------------------------------------------------

describe('getTamperProtection', () => {
  it('calls GET /endpoint/v1/endpoints/:endpointId/tamper-protection', async () => {
    const tamperData = {
      enabled: true,
      password: 'secret123',
      previousPasswords: ['old1', 'old2'],
    };
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: tamperData });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.getTamperProtection.handler(ctx as never, {
      endpointId: ENDPOINT_ID,
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${DATA_REGION}/endpoint/v1/endpoints/${ENDPOINT_ID}/tamper-protection`,
      })
    );
    // Recovery password and password history must be stripped — they are endpoint credentials
    expect(result).toEqual({ enabled: true });
    expect(result).not.toHaveProperty('password');
    expect(result).not.toHaveProperty('previousPasswords');
  });
});

// ---------------------------------------------------------------------------
// Handler: updateTamperProtection
// ---------------------------------------------------------------------------

describe('updateTamperProtection', () => {
  it('POSTs with enabled and optional regeneratePassword', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { enabled: false } });
    const ctx = makeCtx(client);

    await SophosCentral.actions.updateTamperProtection.handler(ctx as never, {
      endpointId: ENDPOINT_ID,
      enabled: false,
      regeneratePassword: true,
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/endpoint/v1/endpoints/${ENDPOINT_ID}/tamper-protection`,
        data: { enabled: false, regeneratePassword: true },
      })
    );
  });

  it('strips password fields from the response — only enabled is returned', async () => {
    // The Sophos response includes `password` and `previousPasswords` when regeneratePassword is
    // true. These must never be forwarded to API callers.
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({
      data: {
        enabled: true,
        password: 's3cr3t-recovery-password',
        previousPasswords: ['old-password-1', 'old-password-2'],
      },
    });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.updateTamperProtection.handler(ctx as never, {
      endpointId: ENDPOINT_ID,
      enabled: true,
      regeneratePassword: true,
    });

    expect(result).toEqual({ enabled: true });
  });
});

// ---------------------------------------------------------------------------
// Handler: listBlockedItems
// ---------------------------------------------------------------------------

describe('listBlockedItems', () => {
  it('calls GET /endpoint/v1/settings/blocked-items', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { items: [], pages: { total: 1 } } });
    const ctx = makeCtx(client);

    await SophosCentral.actions.listBlockedItems.handler(ctx as never, { pageSize: 20 });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/endpoint/v1/settings/blocked-items`,
      })
    );
  });
});

// ---------------------------------------------------------------------------
// Handler: addBlockedItem
// ---------------------------------------------------------------------------

describe('addBlockedItem', () => {
  const SHA256 = 'a'.repeat(64);

  it('POSTs sha256 with required comment to /endpoint/v1/settings/blocked-items', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { id: 'item-1', type: 'sha256' } });
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.addBlockedItem.handler(ctx as never, {
      sha256: SHA256,
      comment: 'Block malicious hash',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        data: expect.objectContaining({
          type: 'sha256',
          properties: { sha256: SHA256 },
          comment: 'Block malicious hash',
        }),
      })
    );
    expect(result).toEqual({ id: 'item-1', type: 'sha256' });
  });

  it('returns soft success when hash is already blocked (409)', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockRejectedValue(
      Object.assign(new Error('Conflict'), { response: { status: 409, data: {} } })
    );
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.addBlockedItem.handler(ctx as never, {
      sha256: SHA256,
      comment: 'Block malicious hash',
    });

    expect(result).toEqual({ alreadyBlocked: true, sha256: SHA256 });
  });
});

// ---------------------------------------------------------------------------
// Handler: addAllowedItem
// ---------------------------------------------------------------------------

describe('addAllowedItem', () => {
  it('POSTs to /endpoint/v1/settings/allowed-items with required comment', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: { id: 'allowed-1' } });
    const ctx = makeCtx(client);

    await SophosCentral.actions.addAllowedItem.handler(ctx as never, {
      type: 'path',
      properties: { path: '/usr/bin/example' },
      comment: 'Allow trusted binary',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/endpoint/v1/settings/allowed-items`,
        data: {
          type: 'path',
          properties: { path: '/usr/bin/example' },
          comment: 'Allow trusted binary',
        },
      })
    );
  });

  it('returns soft success when item is already allowed (409)', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockRejectedValue(
      Object.assign(new Error('Conflict'), { response: { status: 409, data: {} } })
    );
    const ctx = makeCtx(client);

    const result = await SophosCentral.actions.addAllowedItem.handler(ctx as never, {
      type: 'sha256',
      properties: { sha256: 'a'.repeat(64) },
      comment: 'Allow known file',
    });

    expect(result).toEqual({ alreadyAllowed: true, type: 'sha256' });
  });
});

// ---------------------------------------------------------------------------
// Handler: deleteBlockedItem
// ---------------------------------------------------------------------------

describe('deleteBlockedItem', () => {
  it('calls DELETE /endpoint/v1/settings/blocked-items/:id', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockResolvedValue({ data: {} });
    const ctx = makeCtx(client);

    await SophosCentral.actions.deleteBlockedItem.handler(ctx as never, {
      blockedItemId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b',
    });

    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'DELETE',
        url: `${DATA_REGION}/endpoint/v1/settings/blocked-items/3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b`,
      })
    );
  });
});

// ---------------------------------------------------------------------------
// Handler: listDetections (async 2-step)
// ---------------------------------------------------------------------------

describe('listDetections', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('submits query, polls for completion, then fetches results', async () => {
    const client = makeClient();

    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });

    // submit → poll (running) → poll (succeeded) → results
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } })
      .mockResolvedValueOnce({ data: { status: 'running' } })
      .mockResolvedValueOnce({ data: { result: 'succeeded' } })
      .mockResolvedValueOnce({ data: { items: [{ id: 'det-1' }] } });

    jest.useFakeTimers();
    const ctx = makeCtx(client);

    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {
      pageSize: 10,
    });
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    // submit call
    expect(client.request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'POST',
        url: `${DATA_REGION}/detections/v1/queries/detections`,
        headers: { 'X-Tenant-ID': TENANT_ID },
      })
    );
    // results call
    expect(client.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/detections/v1/queries/detections/${RUN_ID}/results`,
        params: expect.objectContaining({ pageSize: 10 }),
      })
    );
    expect(result).toEqual({ items: [{ id: 'det-1' }], runId: RUN_ID });
  });

  it('throws when submit returns no runId', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request.mockResolvedValueOnce({ data: {} }); // no runId

    const ctx = makeCtx(client);
    await expect(SophosCentral.actions.listDetections.handler(ctx as never, {})).rejects.toThrow(
      'submit did not return a query id'
    );
  });

  it('polls to confirm run is complete when runId is provided, then fetches results', async () => {
    // The continuation path (pagination or resume after pending) always polls once first to
    // confirm the run succeeded before fetching results. This prevents fetching from a run
    // that is still in progress (e.g. when resuming after a pending timeout).
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    // poll (immediate, no sleep) → succeeded; then results
    client.request
      .mockResolvedValueOnce({ data: { result: 'succeeded' } }) // poll GET
      .mockResolvedValueOnce({ data: { items: [{ id: 'det-2' }] } }); // results GET

    const ctx = makeCtx(client);
    const result = await SophosCentral.actions.listDetections.handler(ctx as never, {
      runId: RUN_ID,
      page: 2,
      pageSize: 10,
    });

    // Two request calls: poll GET then results GET
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(client.request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/detections/v1/queries/detections/${RUN_ID}`,
      })
    );
    expect(client.request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'GET',
        url: `${DATA_REGION}/detections/v1/queries/detections/${RUN_ID}/results`,
        params: expect.objectContaining({ page: 2, pageSize: 10 }),
      })
    );
    expect(result).toEqual({ items: [{ id: 'det-2' }], runId: RUN_ID });
  });

  it('returns runId in the first-call result for use in pagination', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    // submit → poll (succeeded) → results
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } })
      .mockResolvedValueOnce({ data: { result: 'succeeded' } })
      .mockResolvedValueOnce({ data: { items: [] } });

    jest.useFakeTimers();
    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {});
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.runId).toBe(RUN_ID);
  });

  it('throws when query run ends in a non-succeeded terminal state', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockResolvedValueOnce({ data: { result: 'failed' } }); // poll → terminal

    jest.useFakeTimers();
    const ctx = makeCtx(client);

    const expectation = expect(
      SophosCentral.actions.listDetections.handler(ctx as never, {})
    ).rejects.toThrow('ended with state "failed"');
    await jest.runAllTimersAsync();
    await expectation;
  });

  it('wraps a 403 submit error so the agent sees a readable message, not a raw Axios error', async () => {
    // A 403 on submit means the tenant has no XDR licence.
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request.mockRejectedValueOnce(
      Object.assign(new Error('Forbidden'), {
        response: {
          status: 403,
          data: { error: 'forbidden', message: 'XDR licence required' },
        },
      })
    );
    const ctx = makeCtx(client);

    await expect(SophosCentral.actions.listDetections.handler(ctx as never, {})).rejects.toThrow(
      'XDR licence required'
    );
  });

  it('wraps a 404 results error so the agent sees a readable message for a stale runId', async () => {
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    // Caller passes a runId whose run succeeded, but the results page has expired (404)
    client.request
      .mockResolvedValueOnce({ data: { result: 'succeeded' } }) // poll GET succeeds
      .mockRejectedValueOnce(
        Object.assign(new Error('Not Found'), {
          response: { status: 404, data: { message: 'Run not found' } },
        })
      ); // results GET returns 404
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.listDetections.handler(ctx as never, { runId: RUN_ID })
    ).rejects.toThrow('Run not found');
  });

  it('returns runId with state "pending" when the polling deadline expires before a terminal state', async () => {
    // The client-side 90-second poll budget expired. The connector returns
    // { runId, state: 'pending' } so the caller can pass that runId back to resume.
    // 'pending' distinguishes this from the Sophos server-side 'timedOut' terminal state
    // (which throws), so callers can tell the two apart.
    jest.useFakeTimers();
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    // submit succeeds; every poll returns 'running' so the loop never exits normally
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } })
      .mockResolvedValue({ data: { status: 'running' } });

    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {});

    // Advance past the 90 s deadline (18 × 5 s sleeps = 90 s, then afterSleep < MIN_POLL_TIMEOUT_MS).
    // No request with timeout: 0 (or below the minimum) should ever be attempted.
    await jest.advanceTimersByTimeAsync(90_001);
    const result = await resultPromise;

    expect(result).toMatchObject({ runId: RUN_ID, state: 'pending' });
  });

  it('uses the remaining poll budget as the per-request timeout when Kibana HTTP timeout is 0 (disabled)', async () => {
    // xpack.actions.responseTimeout: 0ms sets client.defaults.timeout to 0, which Axios
    // interprets as "no timeout". Passing Math.min(0, afterSleep) = 0 to Axios would let a
    // stalled poll request outlive the 90-second budget. The helper must treat 0 as "no cap".
    jest.useFakeTimers();
    const client = makeClient();
    // Simulate responseTimeout: 0ms
    (client as unknown as { defaults: { timeout: number } }).defaults = { timeout: 0 };
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockResolvedValueOnce({ data: { result: 'succeeded' } }) // poll
      .mockResolvedValueOnce({ data: { items: [] } }); // results

    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {});
    await jest.runAllTimersAsync();
    await resultPromise;

    // The poll request must NOT use timeout: 0 — it should use the remaining budget (> 0)
    const pollCall = client.request.mock.calls[1][0];
    expect(pollCall.timeout).toBeGreaterThan(0);
  });

  it('resumes a still-pending run when runId is provided — polls until success without a new submit', async () => {
    // After a pending timeout the caller passes the same runId back. The continuation path
    // must poll (without sleeping on the first check) until the run succeeds, then fetch
    // results — no new submit query must be issued.
    jest.useFakeTimers();
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    // Immediate poll check → still running; after one sleep → succeeded; then results
    client.request
      .mockResolvedValueOnce({ data: { status: 'running' } }) // immediate poll (no sleep)
      .mockResolvedValueOnce({ data: { result: 'succeeded' } }) // poll after 5 s sleep
      .mockResolvedValueOnce({ data: { items: [{ id: 'det-3' }] } }); // results

    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {
      runId: RUN_ID,
    });
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    // No submit POST was issued — the caller resumed an existing run
    expect(client.request).not.toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: expect.stringContaining('/queries/detections'),
      })
    );
    expect(result).toEqual({ items: [{ id: 'det-3' }], runId: RUN_ID });
  });

  it('returns pending when an in-flight poll times out at the budget boundary, not an HTTP error', async () => {
    // When afterSleep is used as the Axios request timeout (no clientCap or afterSleep < clientCap),
    // an Axios ECONNABORTED means the poll budget expired during the request itself.
    // This should return { runId, state: 'pending' } so the caller can resume with that runId,
    // rather than surface a confusing network error.
    //
    // The mock rejects after config.timeout ms (via a setTimeout driven by fake timers), so the
    // test proves the right timeout was passed to Axios — not just that ECONNABORTED is handled.
    jest.useFakeTimers();
    const client = makeClient();
    // No client cap — afterSleep (90 000 − 5 000 = 85 000 ms) becomes the Axios timeout.
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockImplementationOnce(
        (config: { timeout?: number }) =>
          new Promise((_, reject) =>
            setTimeout(
              () =>
                reject(
                  Object.assign(new Error(`timeout of ${config.timeout}ms exceeded`), {
                    code: 'ECONNABORTED',
                  })
                ),
              config.timeout
            )
          )
      ); // poll: rejects with ECONNABORTED after exactly config.timeout ms

    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections.handler(ctx as never, {});
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    // The budget after a 5 000 ms sleep is 85 000 ms — that must be the Axios timeout.
    expect(client.request).toHaveBeenNthCalledWith(2, expect.objectContaining({ timeout: 85_000 }));
    expect(result).toMatchObject({ runId: RUN_ID, state: 'pending' });
  });

  it('throws a poll timeout when it is caused by a shorter Kibana responseTimeout, not the budget', async () => {
    // When clientCap (Kibana responseTimeout) is shorter than the remaining budget,
    // effectiveTimeout = clientCap < afterSleep, so isBudgetLimited = false.
    // An ECONNABORTED in this case is a real configuration timeout — it must throw.
    //
    // The mock rejects after config.timeout ms (via a setTimeout driven by fake timers), so the
    // test proves the clientCap was actually passed to Axios — not just that the error propagates.
    jest.useFakeTimers();
    const client = makeClient();
    // Simulate a 3-second Kibana responseTimeout — shorter than the 90-second poll budget.
    (client as unknown as { defaults: { timeout: number } }).defaults = { timeout: 3_000 };
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockImplementationOnce(
        (config: { timeout?: number }) =>
          new Promise((_, reject) =>
            setTimeout(
              () =>
                reject(
                  Object.assign(new Error(`timeout of ${config.timeout}ms exceeded`), {
                    code: 'ECONNABORTED',
                  })
                ),
              config.timeout
            )
          )
      ); // poll: rejects with ECONNABORTED after exactly config.timeout ms

    const ctx = makeCtx(client);
    const resultPromise = SophosCentral.actions.listDetections
      .handler(ctx as never, {})
      .catch((e) => e);
    await jest.runAllTimersAsync();
    const result = await resultPromise;

    // The clientCap (3 000 ms) is shorter than the remaining budget — that must be the Axios timeout.
    expect(client.request).toHaveBeenNthCalledWith(2, expect.objectContaining({ timeout: 3_000 }));
    // Must be an error, not a pending object
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toMatchObject({ state: 'pending' });
  });

  it('attaches runId to poll errors after submission so callers know to resume, not resubmit', async () => {
    // A 5xx during the poll step must carry runId on the error. Without it, Agent Builder
    // would retry with the original parameters (no runId), starting a second query instead
    // of recovering the run Sophos already accepted.
    jest.useFakeTimers();
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockRejectedValueOnce(
        Object.assign(new Error('Service Unavailable'), {
          response: { status: 503, headers: {}, data: { message: 'Service unavailable' } },
        })
      ); // poll fails with 503

    const ctx = makeCtx(client);
    let caught: (Error & { runId?: string }) | undefined;
    const p = SophosCentral.actions.listDetections.handler(ctx as never, {});
    const catching = p.catch((err) => {
      caught = err as Error & { runId?: string };
    });
    await jest.runAllTimersAsync();
    await catching;

    expect(caught).toBeInstanceOf(Error);
    expect(caught?.runId).toBe(RUN_ID);
  });

  it('attaches runId to results errors so callers know to resume with the same runId', async () => {
    jest.useFakeTimers();
    const client = makeClient();
    client.get.mockResolvedValue({
      data: { id: TENANT_ID, idType: 'tenant', apiHosts: { dataRegion: DATA_REGION } },
    });
    client.request
      .mockResolvedValueOnce({ data: { runId: RUN_ID } }) // submit
      .mockResolvedValueOnce({ data: { result: 'succeeded' } }) // poll
      .mockRejectedValueOnce(
        Object.assign(new Error('Server Error'), {
          response: { status: 500, headers: {}, data: { message: 'Internal error' } },
        })
      ); // results fails

    const ctx = makeCtx(client);
    let caught: (Error & { runId?: string }) | undefined;
    const p = SophosCentral.actions.listDetections.handler(ctx as never, {});
    const catching = p.catch((err) => {
      caught = err as Error & { runId?: string };
    });
    await jest.runAllTimersAsync();
    await catching;

    expect(caught).toBeInstanceOf(Error);
    expect(caught?.runId).toBe(RUN_ID);
  });
});

// ---------------------------------------------------------------------------
// Error formatting (throwApiError)
// ---------------------------------------------------------------------------

describe('error handling', () => {
  it('formats Sophos API errors with error + message fields', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockRejectedValue(
      Object.assign(new Error('Forbidden'), {
        response: {
          status: 403,
          data: { error: 'forbidden', message: 'Insufficient permissions' },
        },
      })
    );
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.getAlert.handler(ctx as never, { alertId: ALERT_ID })
    ).rejects.toThrow('forbidden: Insufficient permissions (HTTP 403)');
  });

  it('formats Sophos API errors with only message field', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockRejectedValue(
      Object.assign(new Error('Not Found'), {
        response: { status: 404, data: { message: 'Alert not found' } },
      })
    );
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.getAlert.handler(ctx as never, { alertId: ALERT_ID })
    ).rejects.toThrow('Alert not found (HTTP 404)');
  });

  it('uses fallback message when response body has no detail', async () => {
    const client = makeClient();
    stubWhoami(client);
    client.request.mockRejectedValue(
      Object.assign(new Error('Server Error'), {
        response: { status: 500, data: {} },
      })
    );
    const ctx = makeCtx(client);

    await expect(
      SophosCentral.actions.getEndpoint.handler(ctx as never, { endpointId: ENDPOINT_ID })
    ).rejects.toThrow(`Failed to get endpoint ${ENDPOINT_ID} (HTTP 500)`);
  });

  it('attaches the original response to the thrown error so the Actions executor can read HTTP status and retry headers', async () => {
    // The Actions executor reads error.response (AxiosError shape), not the top-level status /
    // retryAfter fields written by throwApiError. A Sophos 429 with Retry-After must keep
    // its wait guidance so the executor can back off correctly.
    const client = makeClient();
    stubWhoami(client);
    const retryResponse = {
      status: 429,
      headers: { 'retry-after': '30' },
      data: { message: 'Too Many Requests' },
    };
    client.request.mockRejectedValue(
      Object.assign(new Error('Too Many Requests'), { response: retryResponse })
    );
    const ctx = makeCtx(client);

    let caughtError: Error & { response?: unknown } = new Error();
    try {
      await SophosCentral.actions.listAlerts.handler(ctx as never, {});
    } catch (err) {
      caughtError = err as Error & { response?: unknown };
    }

    // The thrown error must carry .response so the executor can inspect status and headers
    expect(caughtError.response).toBeDefined();
    expect((caughtError.response as typeof retryResponse).status).toBe(429);
    expect((caughtError.response as typeof retryResponse).headers['retry-after']).toBe('30');
  });
});
