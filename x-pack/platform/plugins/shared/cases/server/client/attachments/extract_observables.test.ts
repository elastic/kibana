/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toKqlExpression } from '@kbn/es-query';
import type { KueryNode } from '@kbn/es-query';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import { type Case, type Observable } from '../../../common/types/domain';
import {
  CASE_CONFIGURE_SAVED_OBJECT,
  MAX_OBSERVABLE_VALUE_LENGTH,
  OBSERVABLE_TYPE_IPV4,
  SECURITY_SOLUTION_OWNER,
} from '../../../common/constants';
import { LICENSING_CASE_OBSERVABLES_FEATURE } from '../../common/constants';
import {
  COMMENT_ATTACHMENT_TYPE,
  SECURITY_ALERT_ATTACHMENT_TYPE,
  SECURITY_EVENT_ATTACHMENT_TYPE,
} from '../../../common/constants/attachments';
import { createCasesClientMockArgs } from '../mocks';
import { createCaseServiceMock, createLicensingServiceMock } from '../../services/mocks';
import { mockCases } from '../../mocks';
import { extractAndAddObservables } from './extract_observables';
import { toObservablesWriteMode } from '../cases/observables_write_mode';
import type { AlertService } from '../../services';

const caseSO = mockCases[0];

type AlertMgetDoc = NonNullable<Awaited<ReturnType<AlertService['getAlerts']>>>['docs'][number];

const makeEcsDoc = (source: Record<string, unknown>): AlertMgetDoc =>
  ({ _source: source, _id: 'doc-1', _index: 'index-1' }) as unknown as AlertMgetDoc;

const makeCase = (extractObservables: boolean): Case =>
  ({
    id: 'case-1',
    owner: SECURITY_SOLUTION_OWNER,
    settings: { syncAlerts: true, extractObservables },
    observables: [],
    total_observables: 0,
  }) as unknown as Case;

const alertAttachment: UnifiedAttachmentPayload = {
  type: SECURITY_ALERT_ATTACHMENT_TYPE,
  attachmentId: 'alert-id-1',
  metadata: { index: 'alert-index-1', rule: { id: 'rule-1', name: 'rule-1' } },
  owner: SECURITY_SOLUTION_OWNER,
};

const eventAttachment: UnifiedAttachmentPayload = {
  type: SECURITY_EVENT_ATTACHMENT_TYPE,
  attachmentId: 'event-id-1',
  metadata: { index: 'event-index-1' },
  owner: SECURITY_SOLUTION_OWNER,
};

const commentAttachment: UnifiedAttachmentPayload = {
  type: COMMENT_ATTACHMENT_TYPE,
  data: { content: 'a comment' },
  owner: SECURITY_SOLUTION_OWNER,
};

describe('extractAndAddObservables', () => {
  let clientArgs: ReturnType<typeof createCasesClientMockArgs>;
  let licensingService: ReturnType<typeof createLicensingServiceMock>;
  let caseService: ReturnType<typeof createCaseServiceMock>;
  let alertsService: jest.Mocked<AlertService>;

  beforeEach(() => {
    jest.clearAllMocks();
    clientArgs = createCasesClientMockArgs();
    licensingService = createLicensingServiceMock();
    caseService = createCaseServiceMock();
    alertsService = clientArgs.services.alertsService as jest.Mocked<AlertService>;

    clientArgs.services.licensingService = licensingService;
    clientArgs.services.caseService = caseService;
    jest
      .mocked(clientArgs.services.caseConfigureService.find)
      .mockResolvedValue({ saved_objects: [] } as unknown as Awaited<
        ReturnType<typeof clientArgs.services.caseConfigureService.find>
      >);
  });

  describe('gating on extractObservables setting', () => {
    it('returns early without calling alertsService when extractObservables is false', async () => {
      const theCase = makeCase(false);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(alertsService.getAlerts).not.toHaveBeenCalled();
    });

    it('returns early without calling alertsService when no alert/event attachments are present', async () => {
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [commentAttachment], theCase, clientArgs);

      expect(alertsService.getAlerts).not.toHaveBeenCalled();
    });
  });

  describe('license gating', () => {
    it('skips extraction and debug-logs when license is below Platinum, but does not throw', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(false);
      const theCase = makeCase(true);

      await expect(
        extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs)
      ).resolves.toBeUndefined();

      expect(alertsService.getAlerts).not.toHaveBeenCalled();
      expect(clientArgs.logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Platinum license required')
      );
    });

    it('calls notifyUsage when license is Platinum', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({ docs: [] });
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(licensingService.notifyUsage).toHaveBeenCalledWith(LICENSING_CASE_OBSERVABLES_FEATURE);
    });
  });

  describe('best-effort: never rethrows', () => {
    it('resolves and warns when alertsService throws', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockRejectedValue(new Error('mget failed'));
      const theCase = makeCase(true);

      await expect(
        extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs)
      ).resolves.toBeUndefined();

      expect(clientArgs.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to extract observables')
      );
    });
  });

  describe('attachment shape normalization', () => {
    it('collects AlertInfo from a unified alert attachment (string id + index)', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(alertsService.getAlerts).toHaveBeenCalledWith([
        { id: 'alert-id-1', index: 'alert-index-1' },
      ]);
    });

    it('collects AlertInfo from a unified alert attachment with array ids', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({ docs: [] });
      const multiAlert: UnifiedAttachmentPayload = {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: ['id-1', 'id-2'],
        metadata: { index: ['idx-1', 'idx-2'], rule: { id: 'r', name: 'r' } },
        owner: SECURITY_SOLUTION_OWNER,
      };
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [multiAlert], theCase, clientArgs);

      expect(alertsService.getAlerts).toHaveBeenCalledWith([
        { id: 'id-1', index: 'idx-1' },
        { id: 'id-2', index: 'idx-2' },
      ]);
    });

    it('collects AlertInfo from a unified event attachment', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({ docs: [] });
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [eventAttachment], theCase, clientArgs);

      expect(alertsService.getAlerts).toHaveBeenCalledWith([
        { id: 'event-id-1', index: 'event-index-1' },
      ]);
    });

    it('collects AlertInfo from a unified alert attachment with a distinct id + index', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({ docs: [] });
      const unifiedAlert: UnifiedAttachmentPayload = {
        type: SECURITY_ALERT_ATTACHMENT_TYPE,
        attachmentId: 'unified-id-1',
        metadata: { index: 'unified-index-1', rule: { id: 'r', name: 'r' } },
        owner: SECURITY_SOLUTION_OWNER,
      };
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [unifiedAlert], theCase, clientArgs);

      expect(alertsService.getAlerts).toHaveBeenCalledWith([
        { id: 'unified-id-1', index: 'unified-index-1' },
      ]);
    });

    it('ignores comment attachments in the AlertInfo collection', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const theCase = makeCase(true);

      await extractAndAddObservables(
        'case-1',
        [commentAttachment, alertAttachment],
        theCase,
        clientArgs
      );

      // Only the alert, not the comment
      expect(alertsService.getAlerts).toHaveBeenCalledWith([
        { id: 'alert-id-1', index: 'alert-index-1' },
      ]);
    });
  });

  describe('observable extraction and persistence', () => {
    it('skips applyObservablesToCase when no docs have _source', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [{ found: false, _id: 'x', _index: 'y' }],
      });
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(caseService.patchCase).not.toHaveBeenCalled();
    });

    it('skips applyObservablesToCase when getAlerts returns no docs', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({ docs: [] });
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(caseService.patchCase).not.toHaveBeenCalled();
    });

    it('persists extracted observables when ECS fields are present', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(caseService.patchCase).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: caseSO.id,
          updatedAttributes: expect.objectContaining({
            observables: expect.arrayContaining([expect.objectContaining({ value: '1.2.3.4' })]),
          }),
        })
      );

      expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(
        clientArgs.request,
        expect.objectContaining({
          caseId: caseSO.id,
          owner: caseSO.attributes.owner,
          observableIds: [expect.any(String)],
          observableTypeKeys: [OBSERVABLE_TYPE_IPV4.key],
        })
      );
      const [[, payload]] = (clientArgs.casesEventBus.emitObservablesAdded as jest.Mock).mock.calls;
      expect(payload).not.toHaveProperty('value');
      expect(payload).not.toHaveProperty('description');
      expect(payload).not.toHaveProperty('observables');
    });

    it('returns the patched case with the new observables and version', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockImplementation(async ({ updatedAttributes }) => ({
        id: caseSO.id,
        type: caseSO.type,
        version: 'patched-version',
        attributes: updatedAttributes,
        references: [],
      }));

      const res = await extractAndAddObservables(
        'case-1',
        [alertAttachment],
        makeCase(true),
        clientArgs
      );

      expect(res?.version).toBe('patched-version');
      expect(res?.attributes.observables).toEqual([
        expect.objectContaining({ typeKey: OBSERVABLE_TYPE_IPV4.key, value: '1.2.3.4' }),
      ]);
      expect(res?.attributes.total_observables).toBe(1);
    });

    it('skips an over-length value, persists the rest, and logs only the count', async () => {
      const overLengthValue = 'h'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1);
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4', 'host.name': overLengthValue })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[patchArgs]] = caseService.patchCase.mock.calls;
      expect(patchArgs.updatedAttributes.observables).toEqual([
        expect.objectContaining({ value: '1.2.3.4' }),
      ]);
      expect(clientArgs.logger.warn).toHaveBeenCalledWith(
        '[extractAndAddObservables] Skipped 1 observable(s) for case case-1: the value exceeds the maximum length'
      );
      expect(JSON.stringify((clientArgs.logger.warn as jest.Mock).mock.calls)).not.toContain(
        overLengthValue
      );
    });

    it('keeps a value of exactly the maximum length', async () => {
      const maxLengthValue = 'h'.repeat(MAX_OBSERVABLE_VALUE_LENGTH);
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'host.name': maxLengthValue })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[patchArgs]] = caseService.patchCase.mock.calls;
      expect(patchArgs.updatedAttributes.observables).toEqual([
        expect.objectContaining({ value: maxLengthValue }),
      ]);
      expect(clientArgs.logger.warn).not.toHaveBeenCalled();
    });

    it('does not read or write the case when every extracted value is over-length', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'host.name': 'h'.repeat(MAX_OBSERVABLE_VALUE_LENGTH + 1) })],
      });

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      expect(caseService.getCase).not.toHaveBeenCalled();
      expect(caseService.patchCase).not.toHaveBeenCalled();
      expect(clientArgs.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Skipped 1 observable(s)')
      );
    });

    it('skips patchCase when extracted observables array is empty (no matching ECS fields)', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'unrelated.field': 'value' })],
      });
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(caseService.patchCase).not.toHaveBeenCalled();
    });

    it('logs a debug message with the count of observables added', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const theCase = makeCase(true);

      await extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs);

      expect(clientArgs.logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Added 1 observable')
      );
    });

    it('does not emit and logs when extraction only finds existing observables', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4' })],
      });
      const existingObservable: Observable = {
        id: '5c431380-c6ef-459f-b0fe-1699e978517b',
        typeKey: OBSERVABLE_TYPE_IPV4.key,
        value: '1.2.3.4',
        description: null,
        createdAt: '2026-09-08T00:00:00.000Z',
        updatedAt: '2026-09-08T00:00:00.000Z',
      };
      caseService.getCase.mockResolvedValue({
        ...caseSO,
        attributes: {
          ...caseSO.attributes,
          observables: [existingObservable],
        },
      });
      const theCase = makeCase(true);

      await expect(
        extractAndAddObservables('case-1', [alertAttachment], theCase, clientArgs)
      ).resolves.toBeUndefined();

      expect(caseService.patchCase).not.toHaveBeenCalled();
      expect(clientArgs.casesEventBus.emitObservablesAdded).not.toHaveBeenCalled();
      expect(clientArgs.logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('No new observables added')
      );
    });

    it('skips a value the case holds in the observables type and counts that type in the stored total', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4', 'host.name': 'host-1' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const { getter } = clientArgs.services.observableService;
      getter.countForCase.mockResolvedValue(1);
      getter.findExisting.mockResolvedValue([
        {
          id: 'type-observable-1',
          typeKey: OBSERVABLE_TYPE_IPV4.key,
          value: '1.2.3.4',
          description: null,
          createdAt: '2026-11-06T09:30:00.000Z',
          updatedAt: null,
        },
      ]);

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[patchArgs]] = caseService.patchCase.mock.calls;
      expect(patchArgs.updatedAttributes).toEqual({
        observables: [expect.objectContaining({ value: 'host-1' })],
        total_observables: 2,
      });
      expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(
        clientArgs.request,
        expect.objectContaining({
          observableIds: [patchArgs.updatedAttributes.observables?.[0].id],
        })
      );
    });
  });

  describe('when new observables are saved as cases-observables objects', () => {
    beforeEach(() => {
      clientArgs.getObservablesWriteMode.mockResolvedValue(toObservablesWriteMode(true));
    });

    it('saves the extracted observables as objects and leaves the case field as it is', async () => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ 'source.ip': '1.2.3.4', 'host.name': 'host-1' })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
      const { observableService } = clientArgs.services;
      observableService.bulkCreate.mockImplementation(async ({ observables }) =>
        observables.map((observable) => ({ ...observable, updatedAt: null }))
      );
      observableService.getter.countForCase.mockResolvedValueOnce(0).mockResolvedValue(2);

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[{ observables: created }]] = observableService.bulkCreate.mock.calls;
      expect(created).toEqual([
        expect.objectContaining({ typeKey: OBSERVABLE_TYPE_IPV4.key, value: '1.2.3.4' }),
        expect.objectContaining({ value: 'host-1' }),
      ]);
      const [[patchArgs]] = caseService.patchCase.mock.calls;
      expect(patchArgs.updatedAttributes).not.toHaveProperty('observables');
      expect(patchArgs.updatedAttributes.total_observables).toBe(2);
      expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(
        clientArgs.request,
        expect.objectContaining({ observableIds: created.map(({ id }) => id) })
      );
    });
  });

  describe('observable types from the configuration', () => {
    beforeEach(() => {
      licensingService.isAtLeastPlatinum.mockResolvedValue(true);
      alertsService.getAlerts.mockResolvedValue({
        docs: [makeEcsDoc({ agent: { id: 'agent-1' }, user: { employee_id: 'E123456' } })],
      });
      caseService.getCase.mockResolvedValue(caseSO);
      caseService.patchCase.mockResolvedValue(caseSO);
    });

    it('extracts with the stored observable types and settings of the case owner', async () => {
      jest.mocked(clientArgs.services.caseConfigureService.find).mockResolvedValue({
        saved_objects: [
          {
            attributes: {
              observableTypes: [{ key: 'employee-id', label: 'Employee ID' }],
              observableTypeSettings: [
                { key: 'observable-type-agent-id', paths: [{ path: 'agent.id', enabled: false }] },
                { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
              ],
            },
          },
        ],
      } as unknown as Awaited<ReturnType<typeof clientArgs.services.caseConfigureService.find>>);

      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[{ options }]] = jest.mocked(clientArgs.services.caseConfigureService.find).mock.calls;
      expect(toKqlExpression(options?.filter as KueryNode)).toBe(
        `${CASE_CONFIGURE_SAVED_OBJECT}.attributes.owner: ${SECURITY_SOLUTION_OWNER}`
      );
      const [[{ updatedAttributes }]] = caseService.patchCase.mock.calls;
      expect(updatedAttributes.observables).toEqual([
        expect.objectContaining({ typeKey: 'employee-id', value: 'E123456' }),
      ]);
    });

    it('skips the extraction and logs a warning when the configuration read fails', async () => {
      jest
        .mocked(clientArgs.services.caseConfigureService.find)
        .mockRejectedValue(new Error('read failed'));

      const result = await extractAndAddObservables(
        'case-1',
        [alertAttachment],
        makeCase(true),
        clientArgs
      );

      expect(result).toBeUndefined();
      expect(caseService.patchCase).not.toHaveBeenCalled();
      expect(clientArgs.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to extract observables for case case-1')
      );
    });

    it('extracts with the default observable types when the owner has no configuration', async () => {
      await extractAndAddObservables('case-1', [alertAttachment], makeCase(true), clientArgs);

      const [[{ updatedAttributes }]] = caseService.patchCase.mock.calls;
      expect(updatedAttributes.observables).toEqual([
        expect.objectContaining({ typeKey: 'observable-type-agent-id', value: 'agent-1' }),
      ]);
    });
  });
});
