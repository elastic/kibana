/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AvailabilityContext } from '@kbn/agent-builder-server';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { getLatestVersion } from '@kbn/agent-builder-common/attachments';
import { OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import { CASE_ATTACHMENT_TYPE } from '../../../common/types/agent_builder/attachment_schemas';
import type { CasesClient } from '../../client';
import { bulkAddObservables, updateObservable } from '../../client/cases/observables';
import { createCasesClientMock, createCasesClientMockArgs } from '../../client/mocks';
import { mockCases } from '../../mocks';
import { createCaseAttachmentType } from '../attachments/case_attachment_type';
import { emitCaseAttachment, toCaseAttachmentData } from '../attachments/emit_attachments';
import { observablesTool } from './observable_tools';
import { makeCoreWithSolution } from '../utils/mock_core_with_solution';
import { createCasesToolAvailability } from '../utils/get_cases_tool_availability';

describe('observablesTool availability', () => {
  it('returns unavailable for es solution', async () => {
    const coreSetup = makeCoreWithSolution('es');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...observablesTool(jest.fn()), availability };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'unavailable', reason: expect.any(String) });
  });

  it('returns available for security solution', async () => {
    const coreSetup = makeCoreWithSolution('security');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...observablesTool(jest.fn()), availability };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'available' });
  });

  it('cacheMode is space', () => {
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([coreMock.createStart(), {}, {}]);
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...observablesTool(jest.fn()), availability };
    expect(tool.availability?.cacheMode).toBe('space');
  });
});

describe('observablesTool case card counts', () => {
  const observable = {
    id: 'observable-1',
    typeKey: OBSERVABLE_TYPE_IPV4.key,
    value: '127.0.0.1',
    description: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: null,
  };
  const caseSO = {
    ...mockCases[0],
    attributes: { ...mockCases[0].attributes, observables: [observable] },
  };

  // The real observables client over mocked services, so the response has the production shape.
  const setup = async (stats: { userComments: number; alerts: number; events: number }) => {
    const clientArgs = createCasesClientMockArgs();
    const { caseService, attachmentService, licensingService, observableService } =
      clientArgs.services;
    licensingService.isAtLeastPlatinum.mockResolvedValue(true);
    observableService.getter.getPreviews.mockResolvedValue(new Map());
    observableService.getter.countForCase.mockResolvedValue(0);
    caseService.getCase.mockResolvedValue(caseSO);
    caseService.patchCase.mockImplementation(async ({ originalCase, updatedAttributes }) => ({
      ...originalCase,
      attributes: updatedAttributes,
    }));
    attachmentService.getter.getCaseAttatchmentStats.mockResolvedValue(
      new Map([[caseSO.id, stats]])
    );

    const casesClientMock = createCasesClientMock();
    const casesClient = {
      cases: {
        get: jest.fn(),
        bulkAddObservables: (params: Parameters<typeof bulkAddObservables>[0]) =>
          bulkAddObservables(params, clientArgs, casesClientMock),
        updateObservable: (
          caseId: string,
          observableId: string,
          params: Parameters<typeof updateObservable>[2]
        ) => updateObservable(caseId, observableId, params, clientArgs, casesClientMock),
      },
    } as unknown as CasesClient;

    const attachments = createAttachmentStateManager([], {
      getTypeDefinition: (type) =>
        type === CASE_ATTACHMENT_TYPE ? (createCaseAttachmentType() as never) : undefined,
    });
    const card = toCaseAttachmentData({
      ...mockCases[0].attributes,
      id: caseSO.id,
      totalAlerts: 3,
      totalComment: 2,
      comments: [],
    } as never);
    await emitCaseAttachment(attachments, card);

    const run = async (args: Record<string, unknown>) => {
      await observablesTool(async () => casesClient).handler(
        { case_id: caseSO.id, ...args } as never,
        {
          attachments,
          events: { sendUiEvent: jest.fn() },
          request: httpServerMock.createKibanaRequest(),
          logger: loggingSystemMock.createLogger(),
        } as never
      );
      return getLatestVersion(attachments.getActive()[0])?.data;
    };

    return { run };
  };

  const addArgs = {
    mode: 'add',
    observables: [{ typeKey: OBSERVABLE_TYPE_IPV4.key, value: '10.0.0.9' }],
  };
  const updateArgs = { mode: 'update', observable_id: observable.id, value: '10.0.0.9' };

  it.each([
    ['adding', addArgs],
    ['updating', updateArgs],
  ])('keeps the alert and comment counts after %s an observable', async (_, args) => {
    const { run } = await setup({ userComments: 2, alerts: 3, events: 0 });

    expect(await run(args)).toMatchObject({ totalAlerts: 3, totalComment: 2 });
  });

  it.each([
    ['adding', addArgs],
    ['updating', updateArgs],
  ])('shows counts that really dropped to zero after %s an observable', async (_, args) => {
    const { run } = await setup({ userComments: 0, alerts: 0, events: 0 });

    expect(await run(args)).toMatchObject({ totalAlerts: 0, totalComment: 0 });
  });
});
