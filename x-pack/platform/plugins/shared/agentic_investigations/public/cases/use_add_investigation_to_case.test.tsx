/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common';
import type { CasesPublicStart } from '@kbn/cases-plugin/public';
import { getSharedInvestigationsQueryClient } from '../shared_query_client';
import { useCasesByConversationIds } from './use_cases_by_conversation_ids';
import { useAddInvestigationToCase } from './use_add_investigation_to_case';

describe('useAddInvestigationToCase', () => {
  const createCasesMock = (existingCaseIds: string[] = []) => {
    const openCreateFlyout = jest.fn();
    const closeCreateFlyout = jest.fn();
    const openExistingModal = jest.fn();
    const closeExistingModal = jest.fn();

    const cases = {
      helpers: {
        canUseCases: jest.fn().mockReturnValue({
          all: true,
          read: true,
          create: true,
          createComment: true,
        }),
      },
      hooks: {
        useCasesAddToNewCaseFlyout: jest.fn(() => ({
          open: openCreateFlyout,
          close: closeCreateFlyout,
        })),
        useCasesAddToExistingCaseModal: jest.fn(() => ({
          open: openExistingModal,
          close: closeExistingModal,
        })),
      },
      api: {
        translateChatAttachments: jest.fn().mockResolvedValue({
          conversation: {
            id: 'conv-1',
            title: 'Investigation title',
            summary: 'Summary text',
            assignees: [],
          },
          attachments: [{ type: 'chat', attachmentId: 'conv-1', data: {} }],
          truncatedAlertsCount: 0,
        }),
        cases: {
          getByAttachmentIds: jest
            .fn()
            .mockResolvedValue(
              existingCaseIds.length > 0
                ? [{ attachmentId: 'conv-1', caseIds: existingCaseIds }]
                : []
            ),
          bulkGet: jest.fn().mockResolvedValue({
            cases: existingCaseIds.map((id) => ({
              id,
              title: `Title for ${id}`,
              owner: SECURITY_SOLUTION_OWNER,
              status: 'open',
            })),
            errors: [],
          }),
        },
      },
    } as unknown as CasesPublicStart;

    return { cases, openCreateFlyout, openExistingModal };
  };

  it('passes a warning callout in headerContent when the investigation is already in a case', async () => {
    const core = coreMock.createStart();
    core.application.getUrlForApp.mockImplementation(
      (appId, opts) => `/app/${appId}${opts?.path ?? ''}`
    );
    const { cases, openCreateFlyout } = createCasesMock(['case-42']);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ ...core, cases }}>{children}</KibanaContextProvider>
    );

    const { result } = renderHook(
      () => useAddInvestigationToCase({ owners: [SECURITY_SOLUTION_OWNER] }),
      { wrapper }
    );

    await act(async () => {
      await result.current.openAddToCase({ conversationId: 'conv-1', mode: 'createCase' });
    });

    expect(openCreateFlyout).toHaveBeenCalledTimes(1);
    const [{ headerContent }] = openCreateFlyout.mock.calls[0];
    expect(headerContent).toBeDefined();

    render(<EuiProvider colorMode="light">{headerContent}</EuiProvider>);
    expect(screen.getByTestId('createCaseAlreadyLinkedCallout')).toBeInTheDocument();
    expect(screen.getByTestId('createCaseExistingCaseLink-case-42')).toHaveTextContent(
      'Title for case-42'
    );
  });

  it('omits headerContent when the investigation is not in any case', async () => {
    const core = coreMock.createStart();
    const { cases, openCreateFlyout } = createCasesMock([]);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ ...core, cases }}>{children}</KibanaContextProvider>
    );

    const { result } = renderHook(
      () => useAddInvestigationToCase({ owners: [SECURITY_SOLUTION_OWNER] }),
      { wrapper }
    );

    await act(async () => {
      await result.current.openAddToCase({ conversationId: 'conv-1', mode: 'createCase' });
    });

    expect(openCreateFlyout).toHaveBeenCalledWith(
      expect.objectContaining({
        headerContent: undefined,
      })
    );
  });

  it('invalidates useCasesByConversationIds on the shared query client after creating or attaching to a case', async () => {
    const sharedClient = await getSharedInvestigationsQueryClient();
    sharedClient.clear();

    let linkedCaseIds: string[] = [];
    const core = coreMock.createStart();
    const { cases } = createCasesMock([]);
    (cases.api.cases.getByAttachmentIds as jest.Mock).mockImplementation(async () =>
      linkedCaseIds.length > 0 ? [{ attachmentId: 'conv-1', caseIds: linkedCaseIds }] : []
    );
    (cases.api.cases.bulkGet as jest.Mock).mockImplementation(async () => ({
      cases: linkedCaseIds.map((id) => ({
        id,
        title: `Title for ${id}`,
        owner: SECURITY_SOLUTION_OWNER,
        status: 'open',
      })),
      errors: [],
    }));

    // Mirrors AlertZero's tree: CasesContext mounts its own inner QueryClientProvider outside
    // the shared investigations QueryClientProvider.
    const casesClient = new QueryClient();
    const FakeCasesContext = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={casesClient}>{children}</QueryClientProvider>
    );

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ ...core, cases }}>
        <FakeCasesContext>
          <QueryClientProvider client={sharedClient}>{children}</QueryClientProvider>
        </FakeCasesContext>
      </KibanaContextProvider>
    );

    const { result } = renderHook(
      () => ({
        linked: useCasesByConversationIds({
          conversationIds: ['conv-1'],
          owners: [SECURITY_SOLUTION_OWNER],
        }),
        addToCase: useAddInvestigationToCase({ owners: [SECURITY_SOLUTION_OWNER] }),
      }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.linked.isLoading).toBe(false));
    expect(result.current.linked.casesByConversationId.get('conv-1')).toBeUndefined();

    const newCaseHookArgs = (cases.hooks.useCasesAddToNewCaseFlyout as jest.Mock).mock.calls[0][0];
    const existingCaseHookArgs = (cases.hooks.useCasesAddToExistingCaseModal as jest.Mock).mock
      .calls[0][0];

    linkedCaseIds = ['case-1'];
    await act(async () => {
      newCaseHookArgs.onSuccess();
    });

    await waitFor(() =>
      expect(result.current.linked.casesByConversationId.get('conv-1')).toEqual([
        expect.objectContaining({ id: 'case-1', title: 'Title for case-1' }),
      ])
    );

    linkedCaseIds = ['case-1', 'case-2'];
    await act(async () => {
      existingCaseHookArgs.onSuccess();
    });

    await waitFor(() =>
      expect(result.current.linked.casesByConversationId.get('conv-1')).toHaveLength(2)
    );

    linkedCaseIds = ['case-1', 'case-2', 'case-3'];
    await act(async () => {
      existingCaseHookArgs.onNoAttachmentsAdded();
    });

    await waitFor(() =>
      expect(result.current.linked.casesByConversationId.get('conv-1')).toHaveLength(3)
    );
  });

  it('forwards investigation assignees to addToExistingCaseModal.open in addToCase mode', async () => {
    const core = coreMock.createStart();
    const { cases, openExistingModal } = createCasesMock([]);
    (cases.api.translateChatAttachments as jest.Mock).mockResolvedValue({
      conversation: {
        id: 'conv-1',
        title: 'Investigation title',
        summary: 'Summary text',
        assignees: ['u-alice', 'u-bob'],
      },
      attachments: [{ type: 'chat', attachmentId: 'conv-1', data: {} }],
      truncatedAlertsCount: 0,
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={{ ...core, cases }}>{children}</KibanaContextProvider>
    );

    const { result } = renderHook(
      () => useAddInvestigationToCase({ owners: [SECURITY_SOLUTION_OWNER] }),
      { wrapper }
    );

    await act(async () => {
      await result.current.openAddToCase({ conversationId: 'conv-1', mode: 'addToCase' });
    });

    expect(openExistingModal).toHaveBeenCalledWith(
      expect.objectContaining({
        assignees: [{ uid: 'u-alice' }, { uid: 'u-bob' }],
        createCaseFlyout: expect.objectContaining({
          initialValue: expect.objectContaining({
            assignees: [{ uid: 'u-alice' }, { uid: 'u-bob' }],
          }),
        }),
      })
    );
  });
});
