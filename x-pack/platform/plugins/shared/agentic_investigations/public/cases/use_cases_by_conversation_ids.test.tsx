/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { CHAT_ATTACHMENT_TYPE, SECURITY_SOLUTION_OWNER } from '@kbn/cases-plugin/common';
import type { CasesPublicStart } from '@kbn/cases-plugin/public';
import {
  fetchCasesByConversationIds,
  useCasesByConversationIds,
} from './use_cases_by_conversation_ids';

const createMockCases = (overrides?: {
  canRead?: boolean;
  byAttachmentIds?: Array<{ attachmentId: string; caseIds: string[] }>;
  bulkCases?: Array<{ id: string; title: string; owner: string; status: string }>;
}) => {
  const canRead = overrides?.canRead ?? true;
  const getByAttachmentIds = jest.fn().mockResolvedValue(overrides?.byAttachmentIds ?? []);
  const bulkGet = jest.fn().mockResolvedValue({ cases: overrides?.bulkCases ?? [], errors: [] });

  return {
    cases: {
      helpers: {
        canUseCases: jest.fn().mockReturnValue({
          all: false,
          read: canRead,
          create: false,
          createComment: false,
        }),
      },
      api: {
        cases: {
          getByAttachmentIds,
          bulkGet,
        },
      },
    } as unknown as CasesPublicStart,
    getByAttachmentIds,
    bulkGet,
  };
};

describe('fetchCasesByConversationIds', () => {
  it('batch-queries chat attachments and enriches matched case titles via bulkGet', async () => {
    const { cases, getByAttachmentIds, bulkGet } = createMockCases({
      byAttachmentIds: [
        { attachmentId: 'conv-1', caseIds: ['case-1', 'case-2'] },
        { attachmentId: 'conv-2', caseIds: ['case-2'] },
      ],
      bulkCases: [
        { id: 'case-1', title: 'Credential theft', owner: SECURITY_SOLUTION_OWNER, status: 'open' },
        { id: 'case-2', title: 'Lateral movement', owner: SECURITY_SOLUTION_OWNER, status: 'open' },
      ],
    });

    const result = await fetchCasesByConversationIds({
      cases,
      conversationIds: ['conv-1', 'conv-2', 'conv-3'],
      owners: [SECURITY_SOLUTION_OWNER],
    });

    expect(getByAttachmentIds).toHaveBeenCalledTimes(1);
    expect(getByAttachmentIds).toHaveBeenCalledWith(
      {
        owner: SECURITY_SOLUTION_OWNER,
        type: CHAT_ATTACHMENT_TYPE,
        attachmentIds: ['conv-1', 'conv-2', 'conv-3'],
      },
      undefined
    );
    expect(bulkGet).toHaveBeenCalledTimes(1);
    expect(bulkGet).toHaveBeenCalledWith({ ids: ['case-1', 'case-2'] }, undefined);

    expect(result.get('conv-1')).toEqual([
      { id: 'case-1', title: 'Credential theft', owner: SECURITY_SOLUTION_OWNER, status: 'open' },
      { id: 'case-2', title: 'Lateral movement', owner: SECURITY_SOLUTION_OWNER, status: 'open' },
    ]);
    expect(result.get('conv-2')).toEqual([
      { id: 'case-2', title: 'Lateral movement', owner: SECURITY_SOLUTION_OWNER, status: 'open' },
    ]);
    expect(result.get('conv-3')).toBeUndefined();
  });

  it('skips bulkGet when no conversations are attached to any case', async () => {
    const { cases, getByAttachmentIds, bulkGet } = createMockCases({
      byAttachmentIds: [],
    });

    const result = await fetchCasesByConversationIds({
      cases,
      conversationIds: ['conv-1'],
      owners: [SECURITY_SOLUTION_OWNER],
    });

    expect(getByAttachmentIds).toHaveBeenCalledTimes(1);
    expect(bulkGet).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });

  it('falls back to case IDs if bulkGet fails', async () => {
    const { cases, bulkGet } = createMockCases({
      byAttachmentIds: [{ attachmentId: 'conv-1', caseIds: ['case-9'] }],
    });
    bulkGet.mockRejectedValueOnce(new Error('network'));

    const result = await fetchCasesByConversationIds({
      cases,
      conversationIds: ['conv-1'],
      owners: [SECURITY_SOLUTION_OWNER],
    });

    expect(result.get('conv-1')).toEqual([
      { id: 'case-9', title: 'case-9', owner: SECURITY_SOLUTION_OWNER },
    ]);
  });
});

describe('useCasesByConversationIds', () => {
  const createWrapper = (cases?: CasesPublicStart) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const services = { ...coreMock.createStart(), cases };

    return ({ children }: { children: React.ReactNode }) => (
      <KibanaContextProvider services={services}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </KibanaContextProvider>
    );
  };

  it('resolves linked cases when the user can read cases', async () => {
    const { cases } = createMockCases({
      byAttachmentIds: [{ attachmentId: 'conv-1', caseIds: ['case-1'] }],
      bulkCases: [
        {
          id: 'case-1',
          title: 'Phishing incident',
          owner: SECURITY_SOLUTION_OWNER,
          status: 'open',
        },
      ],
    });

    const { result } = renderHook(
      () =>
        useCasesByConversationIds({
          conversationIds: ['conv-1'],
          owners: [SECURITY_SOLUTION_OWNER],
        }),
      { wrapper: createWrapper(cases) }
    );

    await waitFor(() => {
      expect(result.current.casesByConversationId.get('conv-1')).toEqual([
        {
          id: 'case-1',
          title: 'Phishing incident',
          owner: SECURITY_SOLUTION_OWNER,
          status: 'open',
        },
      ]);
    });
  });

  it('does not query when the user lacks Cases read privileges', () => {
    const { cases, getByAttachmentIds } = createMockCases({ canRead: false });

    const { result } = renderHook(
      () =>
        useCasesByConversationIds({
          conversationIds: ['conv-1'],
          owners: [SECURITY_SOLUTION_OWNER],
        }),
      { wrapper: createWrapper(cases) }
    );

    expect(getByAttachmentIds).not.toHaveBeenCalled();
    expect(result.current.casesByConversationId.size).toBe(0);
  });
});
