/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';

import {
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
  PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
} from '../../common/constants';
import type { ProvisioningCallbackSOAttributes } from '../types/so_attributes';

import { CloudConnectorCreateError } from '../errors';

import { appContextService } from './app_context';
import { auditLoggingService } from './audit_logging';
import { cloudConnectorService } from './cloud_connector';
import { refreshIacUpgradeStatus } from './cloud_connectors';
import { provisioningCallbackService, PROVISIONING_CALLBACK_TTL_MS } from './provisioning_callback';
import {
  isProvisioningCallbackTokenValid,
  mintProvisioningCallbackToken,
} from './provisioning_callback_token';
import { verifyCallerIdentity } from './provisioning_callback_providers/aws/caller_identity';
import { awsProvisioningCallbackProvider } from './provisioning_callback_providers/aws';
import {
  reportIacProvisionerCallbackIdentityCreated,
  reportIacProvisionerCallbackLaunched,
  reportIacProvisionerCallbackReceived,
  reportIacProvisionerCallbackReportJudged,
} from './telemetry/iac_provisioner_telemetry';

jest.mock('./app_context');
jest.mock('./audit_logging');
// Only the STS round trip is mocked; the patterns the AWS report schema uses stay real.
jest.mock('./provisioning_callback_providers/aws/caller_identity', () => ({
  ...jest.requireActual('./provisioning_callback_providers/aws/caller_identity'),
  verifyCallerIdentity: jest.fn(),
}));
jest.mock('./telemetry/iac_provisioner_telemetry');
jest.mock('./cloud_connectors', () => ({
  ...jest.requireActual('./cloud_connectors'),
  refreshIacUpgradeStatus: jest.fn(),
}));
jest.mock('uuid', () => ({ v4: () => 'cb-1' }));

const mockedAudit = jest.mocked(auditLoggingService);
const mockedRefresh = jest.mocked(refreshIacUpgradeStatus);
const mockedVerify = jest.mocked(verifyCallerIdentity);
const mockedReportReceived = jest.mocked(reportIacProvisionerCallbackReceived);
const mockedReportLaunched = jest.mocked(reportIacProvisionerCallbackLaunched);
const mockedReportJudged = jest.mocked(reportIacProvisionerCallbackReportJudged);
const mockedReportIdentityCreated = jest.mocked(reportIacProvisionerCallbackIdentityCreated);

const ROLE_ARN = 'arn:aws:iam::123456789012:role/ElasticWorkloadIdentity-abc';
const STACK_ARN = 'arn:aws:cloudformation:us-east-1:123456789012:stack/elastic/uuid-1';
/** The values the stack reports, as the record stores them. */
const PAYLOAD = {
  role_arn: ROLE_ARN,
  stack_arn: STACK_ARN,
};
/** The proof of the sending account, as the Lambda attaches it. Judged by the mocked verifier. */
const PROOF = {
  region: 'us-east-1',
  headers: { Authorization: 'AWS4-HMAC-SHA256 ...', 'x-elastic-callback-id': 'cb-1' },
  body: 'Action=GetCallerIdentity&Version=2011-06-15',
};
/** The report as received: the values plus the proof. */
const REPORT = { ...PAYLOAD, origin_proof: PROOF };
const CALLER_ARN =
  'arn:aws:sts::123456789012:assumed-role/elastic-ElasticCallbackFunctionRole-1A2B3C/elastic-ElasticCallbackFunction-A1B2C3';

const NOW = new Date('2026-10-13T10:00:00.000Z');
const FUTURE = '2026-10-13T12:00:00.000Z';
const PAST = '2026-10-13T09:00:00.000Z';

/** A record's own token and the hash stored for it. */
const mintFor = (attributes: Pick<ProvisioningCallbackSOAttributes, 'space_id' | 'expires_at'>) =>
  mintProvisioningCallbackToken({
    callbackId: 'cb-1',
    spaceId: attributes.space_id,
    expiresAt: attributes.expires_at,
  });
const { token: TOKEN, tokenHash: TOKEN_HASH } = mintFor({
  space_id: 'default',
  expires_at: FUTURE,
});
const OTHER_TOKEN = mintFor({ space_id: 'default', expires_at: FUTURE }).token;

const pendingAttrs = (
  overrides: Partial<ProvisioningCallbackSOAttributes> = {}
): ProvisioningCallbackSOAttributes => ({
  provider: 'aws',
  status: 'pending',
  token_hash: TOKEN_HASH,
  created_at: '2026-10-13T09:59:00.000Z',
  created_by: 'elastic',
  space_id: 'default',
  expires_at: FUTURE,
  ...overrides,
});

/** The stored record. Without `updatedAt` a claim on it counts as stale. */
const soWith = (attributes: ProvisioningCallbackSOAttributes, updatedAt?: string) => ({
  id: 'cb-1',
  type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
  references: [],
  version: 'v1',
  ...(updatedAt ? { updated_at: updatedAt } : {}),
  attributes,
});
/** A claim written moments ago, by a request that is still applying it. */
const FRESH = new Date(NOW.getTime() - 5_000).toISOString();
const EMPTY_FIND = { saved_objects: [], total: 0, per_page: 100, page: 1 };

const CONNECTOR_NOT_FOUND = SavedObjectsErrorHelpers.createGenericNotFoundError(
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
  'cb-1'
);

const CLAIM = { status: 'receiving' as const, ...PAYLOAD };
const CLAIMED = pendingAttrs({ status: 'receiving', ...PAYLOAD });

describe('provisioningCallbackService', () => {
  let soClient: ReturnType<typeof savedObjectsClientMock.create>;
  let logger: ReturnType<typeof loggerMock.create>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
    soClient = savedObjectsClientMock.create();
    soClient.find.mockResolvedValue(EMPTY_FIND);
    logger = loggerMock.create();
    jest.mocked(appContextService.getLogger).mockReturnValue(logger);
    mockedVerify.mockResolvedValue({ verified: true, account: '123456789012', arn: CALLER_ARN });
    jest.mocked(appContextService.getInternalUserSOClientForSpaceId).mockReturnValue(soClient);
    jest.spyOn(cloudConnectorService, 'create').mockResolvedValue({
      id: 'cc-1',
      name: 'ElasticWorkloadIdentity-abc',
      cloudProvider: 'aws',
      vars: { role_arn: { type: 'text', value: ROLE_ARN } },
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      packagePolicyCount: 0,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('create', () => {
    beforeEach(() => {
      soClient.create.mockImplementation(async (type, attributes, options) => ({
        id: options?.id ?? 'cb-1',
        type,
        references: [],
        attributes: attributes as ProvisioningCallbackSOAttributes,
      }));
    });

    it('mints a token bound to the record, stores only its hash and returns the token once', async () => {
      const { item, token } = await provisioningCallbackService.create(soClient, {
        provider: 'aws',
        createdBy: 'elastic',
        spaceId: 'default',
      });

      const expiresAt = new Date(NOW.getTime() + PROVISIONING_CALLBACK_TTL_MS).toISOString();
      expect(soClient.create).toHaveBeenCalledWith(
        'fleet-provisioning-callback',
        {
          provider: 'aws',
          status: 'pending',
          token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
          created_at: NOW.toISOString(),
          created_by: 'elastic',
          space_id: 'default',
          expires_at: expiresAt,
        },
        { id: 'cb-1' }
      );
      // The stored hash is the one for this token, this record and this expiry.
      const [, attributes] = soClient.create.mock.calls[0] as [
        string,
        ProvisioningCallbackSOAttributes,
      ];
      expect(token).toMatch(/^[0-9a-f]{64}$/);
      expect(
        isProvisioningCallbackTokenValid(
          token,
          { callbackId: 'cb-1', spaceId: 'default', expiresAt },
          attributes.token_hash
        )
      ).toBe(true);
      expect(attributes.token_hash).not.toBe(token);
      expect(item).toEqual({
        id: 'cb-1',
        provider: 'aws',
        status: 'pending',
        created_at: NOW.toISOString(),
        created_by: 'elastic',
        space_id: 'default',
        expires_at: expiresAt,
      });
      // The returned item never carries the token or its hash.
      expect(JSON.stringify(item)).not.toContain(token);
      expect(item).not.toHaveProperty('token_hash');
      // Operators can see the launch in the server log, without the token.
      expect(logger.info).toHaveBeenCalledWith(
        `Provisioning callback created [id=cb-1] [space_id=default] [expires_at=${expiresAt}]`
      );
      expect(JSON.stringify(logger.info.mock.calls)).not.toContain(token);
      expect(JSON.stringify(mockedAudit.writeCustomAuditLog.mock.calls)).not.toContain(token);
    });

    it('stores the name, account type and template details on the record', async () => {
      const { item } = await provisioningCallbackService.create(soClient, {
        provider: 'aws',
        identity: {
          connector_name: 'my-identity',
          account_type: 'single-account',
          iac_key: 'sha256:abc',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.0.0',
        },
      });

      expect(soClient.create).toHaveBeenCalledWith(
        'fleet-provisioning-callback',
        expect.objectContaining({
          status: 'pending',
          connector_name: 'my-identity',
          account_type: 'single-account',
          iac_key: 'sha256:abc',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.0.0',
        }),
        { id: 'cb-1' }
      );
      expect(item).toMatchObject({ connector_name: 'my-identity', iac_key: 'sha256:abc' });
    });

    it('counts the launch, with the surface and what the template details say about it', async () => {
      await provisioningCallbackService.create(soClient, {
        provider: 'aws',
        surface: 'onboarding',
        identity: {
          account_type: 'organization-account',
          iac_key: 'sha256:abc',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.5.0',
        },
      });

      expect(mockedReportLaunched).toHaveBeenCalledWith({
        callbackId: 'cb-1',
        provider: 'aws',
        surface: 'onboarding',
        hasRenderedTemplate: true,
        blueprintId: 'federated-identity',
        blueprintVersion: '1.5.0',
        accountType: 'organization-account',
      });
      // The surface is for telemetry only; the record does not carry it.
      expect(soClient.create).toHaveBeenCalledWith(
        'fleet-provisioning-callback',
        expect.not.objectContaining({ surface: expect.anything() }),
        { id: 'cb-1' }
      );
    });

    it('counts a launch of the static template as one without a rendered template', async () => {
      await provisioningCallbackService.create(soClient, {
        provider: 'aws',
        identity: { iac_key: null, iac_blueprint_id: null, iac_blueprint_version: null },
      });

      expect(mockedReportLaunched).toHaveBeenCalledWith({
        callbackId: 'cb-1',
        provider: 'aws',
        hasRenderedTemplate: false,
      });
    });

    it('stores the identity a stack update belongs to, so the report updates it instead of creating one', async () => {
      const { item } = await provisioningCallbackService.create(soClient, {
        provider: 'aws',
        cloudConnectorId: 'cc-1',
        identity: { iac_key: 'sha256:new', iac_blueprint_id: 'federated-identity' },
      });

      expect(soClient.create).toHaveBeenCalledWith(
        'fleet-provisioning-callback',
        expect.objectContaining({
          status: 'pending',
          cloud_connector_id: 'cc-1',
          iac_key: 'sha256:new',
          iac_blueprint_id: 'federated-identity',
        }),
        { id: 'cb-1' }
      );
      expect(item).toMatchObject({ cloud_connector_id: 'cc-1', iac_key: 'sha256:new' });
    });
  });

  describe('expired record sweep on create', () => {
    const create = () =>
      provisioningCallbackService.create(soClient, {
        provider: 'aws',
        createdBy: 'elastic',
        spaceId: 'default',
      });

    beforeEach(() => {
      soClient.create.mockResolvedValue(soWith(pendingAttrs()) as any);
    });

    it('deletes records past their expiry once the new one exists, leaving claims being applied', async () => {
      soClient.find.mockResolvedValue({
        ...EMPTY_FIND,
        total: 2,
        saved_objects: [
          { ...soWith(pendingAttrs({ expires_at: PAST })), id: 'old-1' },
          { ...soWith(pendingAttrs({ expires_at: PAST, status: 'received' })), id: 'old-2' },
        ] as any,
      });

      await create();

      expect(soClient.find).toHaveBeenCalledWith({
        type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        filter: `${PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE}.attributes.expires_at < "${NOW.toISOString()}" and not ${PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE}.attributes.status: receiving`,
        perPage: 100,
      });
      expect(soClient.bulkDelete).toHaveBeenCalledWith([
        { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'old-1' },
        { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'old-2' },
      ]);
    });

    it('deletes nothing when no record has expired', async () => {
      await create();

      expect(soClient.bulkDelete).not.toHaveBeenCalled();
    });

    it('still returns the new record when the sweep fails', async () => {
      soClient.find.mockRejectedValue(new Error('search down'));

      const { item, token } = await create();

      expect(item.id).toBe('cb-1');
      expect(token).toHaveLength(64);
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not delete expired provisioning callbacks: search down'
      );
    });
  });

  describe('get', () => {
    it('returns undefined for an unknown id', async () => {
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'nope'
        )
      );
      expect(await provisioningCallbackService.get(soClient, 'nope')).toBeUndefined();
    });

    it('strips the token hash from the item', async () => {
      soClient.get.mockResolvedValue(soWith(pendingAttrs()));
      const item = await provisioningCallbackService.get(soClient, 'cb-1');
      expect(item).toEqual({
        id: 'cb-1',
        provider: 'aws',
        status: 'pending',
        created_at: '2026-10-13T09:59:00.000Z',
        created_by: 'elastic',
        space_id: 'default',
        expires_at: FUTURE,
      });
    });

    it('never writes, even for a stale claim', async () => {
      soClient.get.mockResolvedValue(soWith(CLAIMED));

      const item = await provisioningCallbackService.get(soClient, 'cb-1');

      expect(item).toMatchObject({ status: 'receiving', ...PAYLOAD });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });
  });

  describe('poll', () => {
    const poll = (spaceId = 'default') =>
      provisioningCallbackService.poll(soClient, 'cb-1', spaceId);

    it('returns undefined for an unknown id', async () => {
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );
      expect(await poll()).toBeUndefined();
    });

    it('returns undefined for a record of another space, without applying anything it holds', async () => {
      soClient.get.mockResolvedValue(soWith(CLAIMED));

      expect(await poll('marketing')).toBeUndefined();
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });

    it('returns a pending record as is', async () => {
      soClient.get.mockResolvedValue(soWith(pendingAttrs()));

      expect(await poll()).toMatchObject({ status: 'pending' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('leaves a fresh claim to the request holding it', async () => {
      soClient.get.mockResolvedValue(soWith(CLAIMED, FRESH) as any);

      expect(await poll()).toMatchObject({ status: 'receiving', ...PAYLOAD });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });

    it('leaves an expired record alone', async () => {
      soClient.get.mockResolvedValue(soWith(pendingAttrs({ expires_at: PAST, ...PAYLOAD })));

      expect(await poll()).toMatchObject({ status: 'pending' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('applies the stored report of a stale claim, so the browser poll recovers a dead request', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);

      const item = await poll();

      // Taken over with a guarded write of its own, applied, and finished under that version.
      expect(soClient.update).toHaveBeenNthCalledWith(
        1,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        CLAIM,
        { version: 'v1' }
      );
      expect(cloudConnectorService.create).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({ vars: { role_arn: { type: 'text', value: ROLE_ARN } } }),
        { id: 'cb-1' }
      );
      expect(soClient.update).toHaveBeenNthCalledWith(
        2,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        expect.objectContaining({ status: 'received', cloud_connector_id: 'cc-1' }),
        { version: 'v2' }
      );
      expect(item).toMatchObject({ status: 'received', cloud_connector_id: 'cc-1', ...PAYLOAD });
    });

    it('counts the identity the poll makes as recovered by the poll', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);

      await poll();

      expect(mockedReportIdentityCreated).toHaveBeenCalledWith({
        callbackId: 'cb-1',
        provider: 'aws',
        source: 'poll_recovery',
        success: true,
        applyLatencyMs: expect.any(Number),
      });
    });

    it('counts a recovery whose connector could not be made as a failed identity', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValue(new CloudConnectorCreateError('boom'));

      await poll();

      expect(mockedReportIdentityCreated).toHaveBeenCalledWith({
        callbackId: 'cb-1',
        provider: 'aws',
        source: 'poll_recovery',
        success: false,
        errorClass: 'cloud_connector_create',
        applyLatencyMs: expect.any(Number),
      });
    });

    it('hands the record back pending when the stored report cannot be applied', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValue(new CloudConnectorCreateError('boom'));

      const item = await poll();

      expect(soClient.update).toHaveBeenLastCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'pending' },
        { version: 'v2' }
      );
      expect(item).toMatchObject({ status: 'pending', ...PAYLOAD });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Could not apply the stored report of provisioning callback \[id=cb-1\]: .*boom$/
        )
      );
    });

    it('returns what another attempt stored when the takeover loses', async () => {
      soClient.get
        .mockResolvedValueOnce(soWith(CLAIMED))
        .mockResolvedValueOnce(soWith(CLAIMED, FRESH) as any);
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const item = await poll();

      expect(item).toMatchObject({ status: 'receiving' });
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });

    it('retries a report that was released back to pending once it is stale', async () => {
      // A failed creation hands the record back pending with its values kept.
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(pendingAttrs(PAYLOAD));
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);

      const item = await poll();

      expect(cloudConnectorService.create).toHaveBeenCalledTimes(1);
      expect(item).toMatchObject({ status: 'received', cloud_connector_id: 'cc-1' });
    });

    it('does not retry a released report that was just released', async () => {
      soClient.get.mockResolvedValue(soWith(pendingAttrs(PAYLOAD), FRESH) as any);

      expect(await poll()).toMatchObject({ status: 'pending' });
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });
  });

  describe('receive', () => {
    /** The record, and the stored cloud connector its id (or `cloud_connector_id`) names, if any. */
    const mockRecord = (
      attributes: ProvisioningCallbackSOAttributes,
      connector?: {
        name: string;
        cloudProvider?: string;
        vars?: unknown;
        iac_deployment_id?: string;
      }
    ) => {
      soClient.get.mockImplementation(async (type, id) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(attributes);
        }
        if (connector) {
          return { id, type, references: [], attributes: connector } as any;
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({
        id: 'cb-1',
        type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        references: [],
        version: 'v2',
        attributes: {},
      });
    };

    it("is invalid when the report is not shaped for the record's provider, before any proof is checked", async () => {
      mockRecord(pendingAttrs());
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: { principal_id: 'not-an-aws-report', origin_proof: PROOF } as any,
      });
      expect(result).toEqual({ outcome: 'invalid', message: expect.stringMatching(/role_arn/) });
      expect(mockedVerify).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it("judges the report with the record's provider module", async () => {
      const validateReport = jest.spyOn(awsProvisioningCallbackProvider, 'validateReport');
      const verifyOrigin = jest.spyOn(awsProvisioningCallbackProvider, 'verifyOrigin');
      mockRecord(pendingAttrs());
      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(validateReport).toHaveBeenCalledWith(PAYLOAD);
      expect(verifyOrigin).toHaveBeenCalledWith(
        PROOF,
        { callbackId: 'cb-1', report: PAYLOAD },
        { verifierUrl: undefined }
      );
    });

    it('is invalid for a record whose provider has no receiver, before any proof is checked', async () => {
      mockRecord(pendingAttrs({ provider: 'azure' }));
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(result).toEqual({
        outcome: 'invalid',
        message: expect.stringContaining('azure'),
      });
      expect(mockedVerify).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is not_found for an unknown record', async () => {
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'nope'
        )
      );
      const result = await provisioningCallbackService.receive(soClient, 'nope', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'not_found' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is not_found when the token is not the one bound to the record, and audit-logs the rejection without the token', async () => {
      mockRecord(pendingAttrs());
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: OTHER_TOKEN,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'not_found' });
      expect(soClient.update).not.toHaveBeenCalled();
      // A caller without the token is not worth an STS round trip.
      expect(mockedVerify).not.toHaveBeenCalled();
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledTimes(1);
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback report rejected: unknown record or token',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
        },
      });
      // Nothing the caller sent is written: not the token, not the id, not the ARNs.
      const written = JSON.stringify(mockedAudit.writeCustomAuditLog.mock.calls);
      expect(written).not.toContain(OTHER_TOKEN);
      expect(written).not.toContain('cb-1');
      expect(written).not.toContain(ROLE_ARN);
    });

    it('is not_found when no token was presented', async () => {
      mockRecord(pendingAttrs());
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: undefined,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'not_found' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is not_found when the record was altered under its hash', async () => {
      // The token was minted for another expiry; the hash no longer matches this record.
      mockRecord(pendingAttrs({ expires_at: '2026-10-13T13:00:00.000Z' }));
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'not_found' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is gone for an expired pending record', async () => {
      const expired = pendingAttrs({ expires_at: PAST });
      const { token, tokenHash } = mintFor(expired);
      mockRecord({ ...expired, token_hash: tokenHash });
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'gone' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is gone for a cancelled record, and audit-logs it', async () => {
      mockRecord(pendingAttrs({ status: 'cancelled' }));
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(result).toEqual({ outcome: 'gone' });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback report rejected: record expired or cancelled',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
        },
        kibana: { saved_object: { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'cb-1' } },
        labels: { role_arn: ROLE_ARN, stack_arn: STACK_ARN },
      });
    });

    it('is gone for a cancelled or expired record of a launch whose blueprint sends a proof, before the proof is asked for', async () => {
      const launched = {
        iac_blueprint_id: 'aws/workload_identity_federation',
        iac_blueprint_version: '1.5.0',
      };
      mockRecord(pendingAttrs({ status: 'cancelled', ...launched }));
      expect(
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        })
      ).toEqual({ outcome: 'gone' });

      const expired = pendingAttrs({ expires_at: PAST, ...launched });
      const { token, tokenHash } = mintFor(expired);
      mockRecord({ ...expired, token_hash: tokenHash });
      expect(
        await provisioningCallbackService.receive(soClient, 'cb-1', { token, payload: PAYLOAD })
      ).toEqual({ outcome: 'gone' });

      // Nothing can come of either record, so neither report was accepted or refused.
      expect(mockedReportReceived).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is gone when the record expires while its proof is being verified, without a claim', async () => {
      mockRecord(pendingAttrs());
      mockedVerify.mockImplementation(async () => {
        jest.setSystemTime(new Date(FUTURE));
        return { verified: true, account: '123456789012', arn: CALLER_ARN };
      });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toEqual({ outcome: 'gone' });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      expect(mockedReportReceived).not.toHaveBeenCalled();
    });

    it('is invalid when the role ARN and the stack ARN are in different accounts', async () => {
      mockRecord(pendingAttrs());
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: { ...REPORT, role_arn: 'arn:aws:iam::999999999999:role/other' },
      });
      expect(result).toEqual({
        outcome: 'invalid',
        message: 'role_arn and stack_arn must be in the same AWS account',
      });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(mockedVerify).not.toHaveBeenCalled();
    });

    it("ignores a verifier URL configured for another provider than the record's", async () => {
      mockRecord(pendingAttrs());
      jest.mocked(appContextService.getConfig).mockReturnValue({
        developer: { provisioningCallbackVerifierUrls: { azure: 'http://localhost:8092/' } },
      } as any);

      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(mockedVerify).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        stsUrl: undefined,
      });
    });

    it('has the proof verified against the record id and the values, at the configured STS', async () => {
      mockRecord(pendingAttrs());
      jest.mocked(appContextService.getConfig).mockReturnValue({
        developer: { provisioningCallbackVerifierUrls: { aws: 'http://localhost:8091/' } },
      } as any);

      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(mockedVerify).toHaveBeenCalledWith(
        PROOF,
        { callbackId: 'cb-1', report: PAYLOAD },
        { stsUrl: 'http://localhost:8091/' }
      );
      expect(logger.info).toHaveBeenCalledWith(
        `Provisioning callback report [id=cb-1] caller identity verified [account=123456789012] [principal=${CALLER_ARN}]`
      );
      expect(mockedReportReceived).toHaveBeenCalledWith({
        provider: 'aws',
        originProof: 'verified',
      });
    });

    it('counts a report once, when it is first applied, not when it is replayed or turned away', async () => {
      // A replay of a received record is not another accepted report.
      mockRecord(pendingAttrs({ status: 'received', received_at: PAST, ...PAYLOAD }));
      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: PAYLOAD,
      });
      expect(mockedReportReceived).not.toHaveBeenCalled();

      // A report to a cancelled record is counted as nothing either: it was not accepted.
      mockRecord(pendingAttrs({ status: 'cancelled' }));
      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: PAYLOAD,
      });
      expect(mockedReportReceived).not.toHaveBeenCalled();
    });

    it('refuses a report without a proof from a launch whose blueprint sends one, before any write', async () => {
      mockRecord(
        pendingAttrs({
          iac_blueprint_id: 'aws/workload_identity_federation',
          iac_blueprint_version: '1.5.0',
        })
      );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: PAYLOAD,
      });

      expect(result).toEqual({
        outcome: 'invalid',
        message:
          'origin_proof is required: the deployment was launched from aws/workload_identity_federation 1.5.0, which sends one',
      });
      expect(mockedVerify).not.toHaveBeenCalled();
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      // A refused report, not a legacy one: the legacy count stays honest.
      expect(mockedReportReceived).toHaveBeenCalledWith({
        provider: 'aws',
        originProof: 'rejected',
      });
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'Provisioning callback report rejected: origin_proof is required: the deployment was launched from aws/workload_identity_federation 1.5.0, which sends one',
          event: expect.objectContaining({ type: ['denied'], outcome: 'failure' }),
        })
      );
    });

    it('accepts a report without a proof, as a stack launched before its Lambda sent one, and counts it', async () => {
      mockRecord(
        pendingAttrs({
          iac_blueprint_id: 'aws/workload_identity_federation',
          iac_blueprint_version: '1.4.0',
        })
      );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: PAYLOAD,
      });

      expect(result).toMatchObject({ outcome: 'received' });
      expect(mockedVerify).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).toHaveBeenCalled();
      // Until every launched stack sends a proof, its absence is accepted as every report was
      // before proofs existed, and counted so the proof can be required once the count is zero.
      expect(logger.warn).toHaveBeenCalledWith(
        'Provisioning callback report [id=cb-1] carries no origin proof; accepted as a report of a deployment launched before proofs were sent'
      );
      expect(mockedReportReceived).toHaveBeenCalledWith({
        provider: 'aws',
        originProof: 'missing',
      });
    });

    it('counts a report when it is first accepted, so one whose connector the poll makes later is not missed', async () => {
      mockRecord(pendingAttrs());
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValueOnce(new CloudConnectorCreateError('boom'));

      await expect(
        provisioningCallbackService.receive(soClient, 'cb-1', { token: TOKEN, payload: PAYLOAD })
      ).rejects.toThrow('boom');
      // The report is on the record, to be applied by a retry or by the browser's poll.
      expect(mockedReportReceived).toHaveBeenCalledTimes(1);
      expect(mockedReportReceived).toHaveBeenCalledWith({
        provider: 'aws',
        originProof: 'missing',
      });

      // The retry of that report, against the record handed back pending with its values, applies
      // it without counting it again.
      mockRecord(pendingAttrs(PAYLOAD));
      expect(
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        })
      ).toMatchObject({ outcome: 'received' });
      expect(mockedReportReceived).toHaveBeenCalledTimes(1);
    });

    it('is unverified, writes nothing and audit-logs when the proof does not verify', async () => {
      mockRecord(pendingAttrs());
      mockedVerify.mockResolvedValue({ verified: false, reason: 'account_mismatch' });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toEqual({ outcome: 'unverified', reason: 'account_mismatch' });
      expect(mockedReportReceived).toHaveBeenCalledWith({
        provider: 'aws',
        originProof: 'rejected',
      });
      // The record stays pending for a report that does verify.
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Provisioning callback report [id=cb-1] caller identity not verified [reason=account_mismatch]'
      );
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message:
          'Provisioning callback report rejected: caller identity not verified (account_mismatch)',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
        },
        kibana: { saved_object: { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'cb-1' } },
        labels: { role_arn: ROLE_ARN, stack_arn: STACK_ARN },
      });
      // The proof is never written anywhere.
      expect(JSON.stringify(mockedAudit.writeCustomAuditLog.mock.calls)).not.toContain(
        'AWS4-HMAC-SHA256'
      );
    });

    it('carries the detail of a rejection to the caller result, for the log line', async () => {
      mockRecord(pendingAttrs());
      mockedVerify.mockResolvedValue({
        verified: false,
        reason: 'sts_unreachable',
        detail: 'TimeoutError',
      });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toEqual({
        outcome: 'unverified',
        reason: 'sts_unreachable',
        detail: 'TimeoutError',
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Provisioning callback report [id=cb-1] caller identity not verified [reason=sts_unreachable] [detail=TimeoutError]'
      );
    });

    describe('counting every report judged', () => {
      it('counts an applied report with how it proved itself, how long after the launch it came and the cost of the check', async () => {
        mockRecord(pendingAttrs());
        mockedVerify.mockImplementation(async () => {
          jest.advanceTimersByTime(250);
          return { verified: true, account: '123456789012', arn: CALLER_ARN };
        });

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });

        expect(mockedReportJudged).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          outcome: 'received',
          originProof: 'verified',
          secondsSinceLaunch: 60,
          verifyLatencyMs: 250,
        });
        expect(mockedReportIdentityCreated).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          source: 'report',
          success: true,
          applyLatencyMs: expect.any(Number),
        });
      });

      it("counts a refused proof with the verifier's reason", async () => {
        mockRecord(pendingAttrs());
        mockedVerify.mockResolvedValue({
          verified: false,
          reason: 'sts_unreachable',
          detail: 'TimeoutError',
        });

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });

        expect(mockedReportJudged).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          outcome: 'unverified',
          rejectionReason: 'sts_unreachable',
          originProof: 'rejected',
          secondsSinceLaunch: 60,
          verifyLatencyMs: expect.any(Number),
        });
        expect(mockedReportIdentityCreated).not.toHaveBeenCalled();
      });

      it('counts a report without a proof as missing when accepted and as a required proof when refused', async () => {
        mockRecord(pendingAttrs());
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'received', originProof: 'missing' })
        );
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.not.objectContaining({ verifyLatencyMs: expect.anything() })
        );

        mockRecord(
          pendingAttrs({
            iac_blueprint_id: 'aws/workload_identity_federation',
            iac_blueprint_version: '1.5.0',
          })
        );
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          outcome: 'invalid',
          rejectionReason: 'proof_required',
          originProof: 'rejected',
          secondsSinceLaunch: 60,
        });
      });

      it('counts a report that admitted no record as not_found of an unknown provider', async () => {
        soClient.get.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError(
            PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
            'nope'
          )
        );

        await provisioningCallbackService.receive(soClient, 'nope', {
          token: TOKEN,
          payload: REPORT,
        });

        expect(mockedReportJudged).toHaveBeenCalledWith({
          provider: 'unknown',
          outcome: 'not_found',
        });
      });

      it('counts a wrong token against the record it was presented for', async () => {
        mockRecord(pendingAttrs());

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: OTHER_TOKEN,
          payload: REPORT,
        });

        expect(mockedReportJudged).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          outcome: 'not_found',
          secondsSinceLaunch: 60,
        });
      });

      it('counts a malformed report as invalid, by the check that refused it', async () => {
        mockRecord(pendingAttrs());
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: { principal_id: 'not-an-aws-report', origin_proof: PROOF } as any,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'invalid', rejectionReason: 'report_shape' })
        );

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: {
            ...REPORT,
            stack_arn: 'arn:aws:cloudformation:us-east-1:999999999999:stack/elastic/uuid-1',
          },
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'invalid', rejectionReason: 'report_values' })
        );

        mockRecord(pendingAttrs({ provider: 'azure' }));
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({
            provider: 'azure',
            outcome: 'invalid',
            rejectionReason: 'no_receiver',
          })
        );
      });

      it('counts a replay, a report to a gone record, a conflict and a report being applied elsewhere', async () => {
        mockRecord(pendingAttrs({ status: 'received', received_at: PAST, ...PAYLOAD }));
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'replay', originProof: 'verified' })
        );

        mockRecord(pendingAttrs({ status: 'cancelled' }));
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'gone' })
        );

        mockRecord(CLAIMED);
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: { ...REPORT, role_arn: 'arn:aws:iam::123456789012:role/another' },
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'conflict' })
        );

        soClient.get.mockResolvedValue(soWith(CLAIMED, FRESH) as any);
        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        });
        expect(mockedReportJudged).toHaveBeenLastCalledWith(
          expect.objectContaining({ outcome: 'receiving' })
        );
        expect(mockedReportIdentityCreated).not.toHaveBeenCalled();
      });

      it('counts a report whose connector could not be made as failed, with the identity failure', async () => {
        mockRecord(pendingAttrs());
        jest
          .mocked(cloudConnectorService.create)
          .mockRejectedValue(new CloudConnectorCreateError('boom'));

        await expect(
          provisioningCallbackService.receive(soClient, 'cb-1', {
            token: TOKEN,
            payload: REPORT,
          })
        ).rejects.toThrow('boom');

        expect(mockedReportJudged).toHaveBeenCalledWith(
          expect.objectContaining({ outcome: 'failed', originProof: 'verified' })
        );
        expect(mockedReportIdentityCreated).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          source: 'report',
          success: false,
          errorClass: 'cloud_connector_create',
          applyLatencyMs: expect.any(Number),
        });
      });

      it('counts a throw before the record was read as an error, not as a failed identity', async () => {
        soClient.get.mockRejectedValue(new Error('saved objects unavailable'));

        await expect(
          provisioningCallbackService.receive(soClient, 'cb-1', {
            token: TOKEN,
            payload: REPORT,
          })
        ).rejects.toThrow('saved objects unavailable');

        expect(mockedReportJudged).toHaveBeenCalledWith({ provider: 'unknown', outcome: 'error' });
        expect(mockedReportIdentityCreated).not.toHaveBeenCalled();
      });

      it('counts a throw while the proof was being judged as an error, with what was known', async () => {
        mockRecord(pendingAttrs());
        mockedVerify.mockRejectedValue(new Error('verifier crashed'));

        await expect(
          provisioningCallbackService.receive(soClient, 'cb-1', {
            token: TOKEN,
            payload: REPORT,
          })
        ).rejects.toThrow('verifier crashed');

        expect(mockedReportJudged).toHaveBeenCalledWith({
          callbackId: 'cb-1',
          provider: 'aws',
          outcome: 'error',
          secondsSinceLaunch: 60,
        });
        expect(mockedReportIdentityCreated).not.toHaveBeenCalled();
      });
    });

    it('claims the record, creates the connector under its id and audit-logs', async () => {
      mockRecord(pendingAttrs());

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      // The claim is guarded by the version read, so two reports cannot both take it.
      expect(soClient.update).toHaveBeenNthCalledWith(
        1,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        CLAIM,
        { version: 'v1' }
      );
      expect(cloudConnectorService.create).toHaveBeenCalledWith(
        soClient,
        {
          name: 'ElasticWorkloadIdentity-abc',
          cloudProvider: 'aws',
          vars: { role_arn: { type: 'text', value: ROLE_ARN } },
          iac_deployment_id: STACK_ARN,
        },
        { id: 'cb-1' }
      );
      expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('default');
      // The finish is guarded by the claim's version, so it cannot land on a claim another
      // attempt has since taken over.
      expect(soClient.update).toHaveBeenNthCalledWith(
        2,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        {
          status: 'received',
          received_at: NOW.toISOString(),
          connector_name: 'ElasticWorkloadIdentity-abc',
          cloud_connector_id: 'cc-1',
        },
        { version: 'v2' }
      );
      // Two audit entries: the identity made from the record, and the report that led to it.
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback received, cloud connector created',
        event: {
          action: 'provisioning_callback_received',
          category: ['database'],
          type: ['creation'],
          outcome: 'success',
        },
        kibana: { saved_object: { type: CLOUD_CONNECTOR_SAVED_OBJECT_TYPE, id: 'cc-1' } },
        labels: { provisioning_callback_id: 'cb-1', role_arn: ROLE_ARN, stack_arn: STACK_ARN },
      });
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback report accepted',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['change'],
          outcome: 'success',
        },
        kibana: { saved_object: { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'cb-1' } },
        labels: { role_arn: ROLE_ARN, stack_arn: STACK_ARN },
      });
      expect(logger.info).toHaveBeenCalledWith(
        'Provisioning callback received [id=cb-1] [cloud_connector_id=cc-1]'
      );
      expect(result).toEqual({
        outcome: 'received',
        item: expect.objectContaining({
          id: 'cb-1',
          status: 'received',
          ...PAYLOAD,
          cloud_connector_id: 'cc-1',
        }),
      });
    });

    it('creates the connector with the name and template details stored on the record', async () => {
      mockRecord(
        pendingAttrs({
          connector_name: 'my-identity',
          account_type: 'organization-account',
          iac_key: 'sha256:abc',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.0.0',
        })
      );
      jest.mocked(cloudConnectorService.create).mockResolvedValue({
        id: 'cb-1',
        name: 'my-identity',
        cloudProvider: 'aws',
        vars: { role_arn: { type: 'text', value: ROLE_ARN } },
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        packagePolicyCount: 0,
      });

      await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(cloudConnectorService.create).toHaveBeenCalledWith(
        soClient,
        expect.objectContaining({
          name: 'my-identity',
          accountType: 'organization-account',
          iac_key: 'sha256:abc',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.0.0',
          iac_deployment_id: STACK_ARN,
          vars: { role_arn: { type: 'text', value: ROLE_ARN } },
        }),
        { id: 'cb-1' }
      );
    });

    it('suffixes the name when that identity name already exists', async () => {
      mockRecord(pendingAttrs({ connector_name: 'my-identity' }));
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValueOnce(
          new CloudConnectorCreateError('A cloud connector with this name already exists')
        )
        .mockResolvedValueOnce({
          id: 'cb-1',
          name: 'my-identity cb-1',
          cloudProvider: 'aws',
          vars: { role_arn: { type: 'text', value: ROLE_ARN } },
          created_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
          packagePolicyCount: 0,
        });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(cloudConnectorService.create).toHaveBeenNthCalledWith(
        2,
        soClient,
        expect.objectContaining({ name: 'my-identity cb-1' }),
        { id: 'cb-1' }
      );
      expect(result).toMatchObject({
        outcome: 'received',
        item: { cloud_connector_id: 'cb-1', connector_name: 'my-identity cb-1' },
      });
    });

    it('judges the report against what a concurrent report stored when it loses the claim', async () => {
      const other = { ...PAYLOAD, role_arn: 'arn:aws:iam::123456789012:role/another' };
      soClient.get
        .mockResolvedValueOnce(soWith(pendingAttrs()))
        .mockResolvedValueOnce(soWith(pendingAttrs({ status: 'receiving', ...other })));
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({
        outcome: 'conflict',
        item: { status: 'receiving', ...other },
      });
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledTimes(1);
    });

    it('takes over a stale claim and finishes it when its connector already exists', async () => {
      // A previous attempt created the connector but died before marking the record received.
      mockRecord(CLAIMED, { name: 'my-identity' });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      // The takeover is a guarded write of its own, so the dead attempt's version is retired
      // and nothing it might still do can touch the record.
      expect(soClient.update).toHaveBeenNthCalledWith(
        1,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        CLAIM,
        { version: 'v1' }
      );
      expect(soClient.update).toHaveBeenNthCalledWith(
        2,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        {
          status: 'received',
          received_at: NOW.toISOString(),
          connector_name: 'my-identity',
          cloud_connector_id: 'cb-1',
        },
        { version: 'v2' }
      );
      expect(result).toMatchObject({
        outcome: 'received',
        item: { status: 'received', cloud_connector_id: 'cb-1', connector_name: 'my-identity' },
      });
    });

    it('answers receiving without writes while a fresh claim is still applying the same report', async () => {
      soClient.get.mockResolvedValue(soWith(CLAIMED, FRESH) as any);

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({ outcome: 'receiving', item: { status: 'receiving' } });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });

    it('answers receiving when it loses the claim to a concurrent copy of the same report', async () => {
      soClient.get
        .mockResolvedValueOnce(soWith(pendingAttrs()))
        .mockResolvedValueOnce(soWith(CLAIMED, FRESH) as any);
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({ outcome: 'receiving', item: { status: 'receiving' } });
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledTimes(1);
    });

    it('answers receiving when another retry takes a stale claim over first', async () => {
      soClient.get
        .mockResolvedValueOnce(soWith(CLAIMED))
        .mockResolvedValueOnce(soWith(CLAIMED, FRESH) as any);
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({ outcome: 'receiving', item: { status: 'receiving' } });
      expect(cloudConnectorService.create).not.toHaveBeenCalled();
    });

    it('returns what the attempt that took the claim over stored when its own finish loses', async () => {
      const finished = pendingAttrs({
        status: 'received',
        ...PAYLOAD,
        cloud_connector_id: 'cc-1',
        connector_name: 'ElasticWorkloadIdentity-abc',
      });
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soClient.get.mock.calls.length > 1 ? soWith(finished) : soWith(pendingAttrs());
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update
        .mockResolvedValueOnce({ version: 'v2' } as any)
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
            'cb-1'
          )
        );

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({
        outcome: 'received',
        item: { status: 'received', cloud_connector_id: 'cc-1' },
      });
    });

    it('marks the record received over a cancel that landed while the connector was being made', async () => {
      const cancelled = pendingAttrs({ status: 'cancelled', ...PAYLOAD, expires_at: PAST });
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soClient.get.mock.calls.length > 1 ? soWith(cancelled) : soWith(pendingAttrs());
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update
        .mockResolvedValueOnce({ version: 'v2' } as any)
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
            'cb-1'
          )
        )
        .mockResolvedValueOnce({} as any);

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(soClient.update).toHaveBeenCalledTimes(3);
      expect(soClient.update).toHaveBeenLastCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        {
          status: 'received',
          received_at: NOW.toISOString(),
          connector_name: 'ElasticWorkloadIdentity-abc',
          cloud_connector_id: 'cc-1',
        }
      );
      expect(result).toMatchObject({
        outcome: 'received',
        item: { status: 'received', cloud_connector_id: 'cc-1' },
      });
      expect(logger.info).toHaveBeenCalledWith(
        'Provisioning callback [id=cb-1] was cancelled while its identity was being created; marking it received [cloud_connector_id=cc-1]'
      );
    });

    it('reuses the connector a concurrent report created when its own create fails', async () => {
      let connectorExists = false;
      soClient.get.mockImplementation(async (type, id) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        if (connectorExists) {
          return { id, type, references: [], attributes: { name: 'my-identity' } } as any;
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({
        id: 'cb-1',
        type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {},
      });
      jest.mocked(cloudConnectorService.create).mockImplementation(async () => {
        connectorExists = true;
        throw new CloudConnectorCreateError('version conflict, document already exists');
      });

      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });

      expect(result).toMatchObject({
        outcome: 'received',
        item: { cloud_connector_id: 'cb-1', connector_name: 'my-identity' },
      });
    });

    it('releases the claim and rethrows when no connector could be made', async () => {
      mockRecord(pendingAttrs());
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValue(new CloudConnectorCreateError('boom'));

      await expect(
        provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        })
      ).rejects.toThrow('boom');
      // Back to pending, so a retry of the report or a cancel from the browser can proceed. The
      // release is guarded by the claim's version so it cannot undo a concurrent attempt.
      expect(soClient.update).toHaveBeenLastCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'pending' },
        { version: 'v2' }
      );
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback report could not be applied',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['error'],
          outcome: 'failure',
        },
        kibana: { saved_object: { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'cb-1' } },
        labels: { role_arn: ROLE_ARN, stack_arn: STACK_ARN },
        error: { message: 'Error creating cloud connector in Fleet, boom' },
      });
    });

    it('leaves the record alone when a concurrent attempt finished it before the release', async () => {
      mockRecord(pendingAttrs());
      soClient.update
        .mockResolvedValueOnce({ version: 'v2' } as any)
        .mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(
            PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
            'cb-1'
          )
        );
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValue(new CloudConnectorCreateError('boom'));

      await expect(
        provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        })
      ).rejects.toThrow('boom');
      expect(jest.mocked(appContextService.getLogger)().warn).not.toHaveBeenCalled();
    });

    it('still rethrows when the claim cannot be released', async () => {
      mockRecord(pendingAttrs());
      soClient.update.mockResolvedValueOnce({} as any).mockRejectedValueOnce(new Error('down'));
      jest
        .mocked(cloudConnectorService.create)
        .mockRejectedValue(new CloudConnectorCreateError('boom'));

      await expect(
        provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: REPORT,
        })
      ).rejects.toThrow('boom');
    });

    it('is a conflict when a different payload arrives while the first is being applied', async () => {
      mockRecord(CLAIMED);
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: { ...REPORT, role_arn: 'arn:aws:iam::123456789012:role/another' },
      });
      expect(result).toMatchObject({ outcome: 'conflict' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is idempotent: the same payload after received is received again without writes', async () => {
      mockRecord(pendingAttrs({ status: 'received', received_at: PAST, ...PAYLOAD }));
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: REPORT,
      });
      expect(result).toMatchObject({ outcome: 'received' });
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('is a conflict when a different payload arrives after received, and audit-logs the values it refused', async () => {
      mockRecord(pendingAttrs({ status: 'received', received_at: PAST, ...PAYLOAD }));
      const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
        token: TOKEN,
        payload: { ...REPORT, role_arn: 'arn:aws:iam::123456789012:role/another' },
      });
      expect(result).toMatchObject({ outcome: 'conflict' });
      expect(soClient.update).not.toHaveBeenCalled();
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'Provisioning callback report rejected: different values already received',
        event: {
          action: 'provisioning_callback_report',
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
        },
        kibana: { saved_object: { type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE, id: 'cb-1' } },
        labels: { role_arn: 'arn:aws:iam::123456789012:role/another', stack_arn: STACK_ARN },
      });
    });

    describe('for a stack update', () => {
      /** A record created for the update of the stack behind connector `cc-1`. */
      const UPDATE_ATTRS = pendingAttrs({
        cloud_connector_id: 'cc-1',
        iac_key: 'sha256:new',
        iac_blueprint_id: 'federated-identity',
        iac_blueprint_version: '1.1.0',
      });
      /** The connector as stored, with the role and stack the record's report must come from. */
      const CONNECTOR = {
        name: 'my-identity',
        cloudProvider: 'aws',
        vars: { role_arn: { type: 'text', value: ROLE_ARN } },
        iac_deployment_id: STACK_ARN,
      };
      const UPDATED = {
        id: 'cc-1',
        name: 'my-identity',
        cloudProvider: 'aws' as const,
        vars: { role_arn: { type: 'text' as const, value: ROLE_ARN } },
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        packagePolicyCount: 1,
      };

      beforeEach(() => {
        jest.spyOn(cloudConnectorService, 'update').mockResolvedValue(UPDATED);
      });

      it('records the template the stack now runs on the identity instead of creating one, and audit-logs the update', async () => {
        mockRecord(UPDATE_ATTRS, CONNECTOR);

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(cloudConnectorService.create).not.toHaveBeenCalled();
        expect(cloudConnectorService.update).toHaveBeenCalledWith(soClient, 'cc-1', {
          iac_key: 'sha256:new',
          iac_blueprint_id: 'federated-identity',
          iac_blueprint_version: '1.1.0',
        });
        expect(appContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalledWith('default');
        expect(soClient.update).toHaveBeenLastCalledWith(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1',
          {
            status: 'received',
            received_at: NOW.toISOString(),
            connector_name: 'my-identity',
            cloud_connector_id: 'cc-1',
          },
          { version: 'v2' }
        );
        expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
          message: 'Provisioning callback received, cloud connector updated',
          event: {
            action: 'provisioning_callback_received',
            category: ['database'],
            type: ['change'],
            outcome: 'success',
          },
          kibana: { saved_object: { type: CLOUD_CONNECTOR_SAVED_OBJECT_TYPE, id: 'cc-1' } },
          labels: { provisioning_callback_id: 'cb-1', role_arn: ROLE_ARN, stack_arn: STACK_ARN },
        });
        expect(result).toEqual({
          outcome: 'received',
          item: expect.objectContaining({
            id: 'cb-1',
            status: 'received',
            ...PAYLOAD,
            cloud_connector_id: 'cc-1',
            connector_name: 'my-identity',
          }),
        });
      });

      it('judges the upgrade status again, against the saved policies, once the key is recorded', async () => {
        // The launched template may grant inputs of an edit that is not saved, so the verdict
        // is recomputed from what is stored rather than assumed up to date.
        mockRecord(UPDATE_ATTRS, CONNECTOR);

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(mockedRefresh).toHaveBeenCalledWith(soClient, 'cc-1', {
          flow: 'iac_callback_recheck',
          contextForLog: 'connector cc-1 after its stack update',
        });
        expect(mockedRefresh.mock.invocationCallOrder[0]).toBeGreaterThan(
          jest.mocked(cloudConnectorService.update).mock.invocationCallOrder[0]
        );
      });

      it('still finishes the record when the upgrade status could not be judged again', async () => {
        // The template is on record; the next check or the daily task settles the status.
        mockRecord(UPDATE_ATTRS, CONNECTOR);
        mockedRefresh.mockRejectedValueOnce(new Error('boom'));

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(result).toMatchObject({ outcome: 'received' });
        expect(logger.warn).toHaveBeenCalledWith(
          'Could not re-check the upgrade status of cloud connector cc-1 after its stack update: boom'
        );
        expect(soClient.update).toHaveBeenLastCalledWith(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1',
          expect.objectContaining({ status: 'received', cloud_connector_id: 'cc-1' }),
          { version: 'v2' }
        );
      });

      it('records the stack on an identity that had none', async () => {
        mockRecord(UPDATE_ATTRS, { ...CONNECTOR, iac_deployment_id: undefined });

        await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(cloudConnectorService.update).toHaveBeenCalledWith(
          soClient,
          'cc-1',
          expect.objectContaining({ iac_deployment_id: STACK_ARN })
        );
      });

      it('is gone, without claiming the record, when the identity no longer exists', async () => {
        mockRecord(UPDATE_ATTRS);

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(result).toEqual({ outcome: 'gone' });
        expect(soClient.update).not.toHaveBeenCalled();
        expect(cloudConnectorService.update).not.toHaveBeenCalled();
      });

      it('is invalid when the report comes from a role other than the identity’s', async () => {
        mockRecord(UPDATE_ATTRS, {
          ...CONNECTOR,
          vars: { role_arn: { type: 'text', value: `${ROLE_ARN}-other` } },
        });

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(result).toEqual({
          outcome: 'invalid',
          message: 'the report is not of the deployment of the identity the update belongs to',
        });
        expect(soClient.update).not.toHaveBeenCalled();
        expect(cloudConnectorService.update).not.toHaveBeenCalled();
      });

      it('is invalid when the report comes from a stack other than the identity’s', async () => {
        mockRecord(UPDATE_ATTRS, { ...CONNECTOR, iac_deployment_id: `${STACK_ARN}-other` });

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(result).toMatchObject({ outcome: 'invalid' });
        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('releases the claim and rethrows when the identity could not be updated', async () => {
        mockRecord(UPDATE_ATTRS, CONNECTOR);
        jest.mocked(cloudConnectorService.update).mockRejectedValue(new Error('boom'));

        await expect(
          provisioningCallbackService.receive(soClient, 'cb-1', {
            token: TOKEN,
            payload: PAYLOAD,
          })
        ).rejects.toThrow('boom');

        expect(soClient.update).toHaveBeenLastCalledWith(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1',
          { status: 'pending' },
          { version: 'v2' }
        );
      });

      it('answers a retry of the same report after received without touching the identity again', async () => {
        mockRecord(
          { ...UPDATE_ATTRS, status: 'received', received_at: NOW.toISOString(), ...PAYLOAD },
          CONNECTOR
        );

        const result = await provisioningCallbackService.receive(soClient, 'cb-1', {
          token: TOKEN,
          payload: PAYLOAD,
        });

        expect(result).toMatchObject({ outcome: 'received' });
        expect(cloudConnectorService.update).not.toHaveBeenCalled();
        expect(soClient.update).not.toHaveBeenCalled();
      });
    });
  });

  describe('cancel', () => {
    it('returns undefined for an unknown record', async () => {
      soClient.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'nope'
        )
      );
      expect(await provisioningCallbackService.cancel(soClient, 'nope')).toBeUndefined();
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('marks a pending record cancelled and audit-logs', async () => {
      soClient.get.mockResolvedValue(soWith(pendingAttrs()));
      soClient.update.mockResolvedValue({
        id: 'cb-1',
        type: PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        references: [],
        attributes: {},
      });

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).toHaveBeenCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'cancelled' },
        { version: 'v1' }
      );
      expect(mockedAudit.writeCustomAuditLog).toHaveBeenCalledWith({
        message: 'User cancelling provisioning callback [id=cb-1]',
      });
      expect(item).toMatchObject({ id: 'cb-1', status: 'cancelled' });
      expect(item).not.toHaveProperty('token_hash');
    });

    it.each(['received', 'cancelled'] as const)('leaves a %s record as it is', async (status) => {
      soClient.get.mockResolvedValue(
        soWith(pendingAttrs({ status, ...PAYLOAD, cloud_connector_id: 'cb-1' }))
      );

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).not.toHaveBeenCalled();
      expect(item).toMatchObject({ status, cloud_connector_id: 'cb-1' });
    });

    it('leaves a report that is still being applied alone', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        throw CONNECTOR_NOT_FOUND;
      });

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).not.toHaveBeenCalled();
      expect(item).toMatchObject({ status: 'receiving', ...PAYLOAD });
    });

    it('retires a claim nobody is applying any more once the record has expired', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(pendingAttrs({ ...CLAIM, expires_at: PAST }));
        }
        throw CONNECTOR_NOT_FOUND;
      });
      soClient.update.mockResolvedValue({} as any);

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).toHaveBeenCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'cancelled' },
        { version: 'v1' }
      );
      expect(item).toMatchObject({ status: 'cancelled', ...PAYLOAD });
      expect(logger.warn).toHaveBeenCalledWith(
        'Provisioning callback [id=cb-1] expired while its report was being applied; no identity was created for it'
      );
    });

    it('reports the identity when its connector lands while the abandoned claim is being cancelled', async () => {
      let connectorLookups = 0;
      soClient.get.mockImplementation(async (type, id) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(pendingAttrs({ ...CLAIM, expires_at: PAST }));
        }
        connectorLookups += 1;
        if (connectorLookups === 1) {
          throw CONNECTOR_NOT_FOUND;
        }
        return { id, type, references: [], attributes: { name: 'my-identity' } } as any;
      });
      soClient.update.mockResolvedValueOnce({ version: 'v2' } as any).mockResolvedValue({} as any);

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).toHaveBeenNthCalledWith(
        1,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'cancelled' },
        { version: 'v1' }
      );
      // Guarded by the cancelled write, so a report that marked it received first is not redone.
      expect(soClient.update).toHaveBeenNthCalledWith(
        2,
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        {
          status: 'received',
          received_at: NOW.toISOString(),
          connector_name: 'my-identity',
          cloud_connector_id: 'cb-1',
        },
        { version: 'v2' }
      );
      expect(item).toMatchObject({ status: 'received', cloud_connector_id: 'cb-1' });
      expect(logger.warn).not.toHaveBeenCalled();
      expect(mockedAudit.writeCustomAuditLog).not.toHaveBeenCalledWith(
        expect.objectContaining({ message: 'User cancelling provisioning callback [id=cb-1]' })
      );
    });

    it('cancels an abandoned claim of a stack update without looking for a connector made by the record', async () => {
      // An update record's connector exists before the report, and nothing on it says whether the
      // report was applied, so there is nothing to recover: the record is cancelled.
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(pendingAttrs({ ...CLAIM, cloud_connector_id: 'cc-1', expires_at: PAST }));
        }
        throw new Error('no connector lookup expected');
      });
      soClient.update.mockResolvedValue({ version: 'v2' } as any);

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.get).not.toHaveBeenCalledWith(
        CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
        expect.anything()
      );
      expect(soClient.update).toHaveBeenCalledTimes(1);
      expect(soClient.update).toHaveBeenCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        { status: 'cancelled' },
        { version: 'v1' }
      );
      expect(item).toMatchObject({ status: 'cancelled', cloud_connector_id: 'cc-1' });
      expect(logger.warn).toHaveBeenCalledWith(
        'Provisioning callback [id=cb-1] expired while its report was being applied; whether the stack update was recorded on cloud connector cc-1 is not known'
      );
    });

    it('leaves a fresh claim on an expired record to the request holding it', async () => {
      soClient.get.mockImplementation(async (type) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(pendingAttrs({ ...CLAIM, expires_at: PAST }), FRESH);
        }
        throw CONNECTOR_NOT_FOUND;
      });

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).not.toHaveBeenCalled();
      expect(item).toMatchObject({ status: 'receiving', ...PAYLOAD });
    });

    it('hands back what a takeover stored when retiring an abandoned claim loses to it', async () => {
      const takenOver = pendingAttrs({
        status: 'received',
        ...PAYLOAD,
        cloud_connector_id: 'cb-1',
        expires_at: PAST,
      });
      soClient.get
        .mockResolvedValueOnce(soWith(pendingAttrs({ ...CLAIM, expires_at: PAST })))
        .mockRejectedValueOnce(CONNECTOR_NOT_FOUND)
        .mockResolvedValueOnce(soWith(takenOver));
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(item).toMatchObject({ status: 'received', cloud_connector_id: 'cb-1' });
    });

    it('finishes a report whose connector exists but was never marked received', async () => {
      soClient.get.mockImplementation(async (type, id) => {
        if (type === PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE) {
          return soWith(CLAIMED);
        }
        return { id, type, references: [], attributes: { name: 'my-identity' } } as any;
      });
      soClient.update.mockResolvedValue({} as any);

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(soClient.update).toHaveBeenCalledWith(
        PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
        'cb-1',
        {
          status: 'received',
          received_at: NOW.toISOString(),
          connector_name: 'my-identity',
          cloud_connector_id: 'cb-1',
        }
      );
      expect(item).toMatchObject({
        status: 'received',
        cloud_connector_id: 'cb-1',
        connector_name: 'my-identity',
      });
    });

    it('hands back what a report stored when it claimed the record first', async () => {
      soClient.get
        .mockResolvedValueOnce(soWith(pendingAttrs()))
        .mockResolvedValueOnce(soWith(CLAIMED));
      soClient.update.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError(
          PROVISIONING_CALLBACK_SAVED_OBJECT_TYPE,
          'cb-1'
        )
      );

      const item = await provisioningCallbackService.cancel(soClient, 'cb-1');

      expect(item).toMatchObject({ status: 'receiving', ...PAYLOAD });
    });
  });
});
