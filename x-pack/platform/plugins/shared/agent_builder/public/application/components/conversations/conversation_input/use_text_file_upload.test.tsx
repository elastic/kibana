/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { useTextFileUpload } from './use_text_file_upload';

const mockCreate = jest.fn();
const mockUpload = jest.fn();
jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    textFilesClient: { create: mockCreate, upload: mockUpload },
  }),
}));

const mockUpsertAttachments = jest.fn();
const mockRemoveAttachment = jest.fn();
let mockStagedAttachments: ConversationAttachment[] = [];
let mockConversationId = 'conv-1';
jest.mock('../../../context/conversation/conversation_context', () => ({
  useConversationContext: () => ({
    attachments: mockStagedAttachments,
    conversationId: mockConversationId,
    upsertAttachments: mockUpsertAttachments,
    removeAttachment: mockRemoveAttachment,
  }),
}));

const addErrorToast = jest.fn();

const setup = () => renderHook(() => useTextFileUpload({ addErrorToast }));

const jsonFile = (name = 'rules.json') => new File([new Uint8Array(10)], name);

describe('useTextFileUpload', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStagedAttachments = [];
    mockConversationId = 'conv-1';
    mockCreate.mockResolvedValue({ file: { id: 'file-abc' } });
    mockUpload.mockResolvedValue(undefined);
    mockUpsertAttachments.mockImplementation((next: ConversationAttachment[]) => {
      mockStagedAttachments = [...mockStagedAttachments, ...next];
    });
  });

  it('should send a client-generated id with each staged file', async () => {
    const { result } = setup();

    act(() => {
      result.current.handleTextFile(jsonFile('a.json'));
      result.current.handleTextFile(jsonFile('b.json'));
    });
    await waitFor(() => expect(mockUpsertAttachments).toHaveBeenCalledTimes(2));

    const firstId = mockUpsertAttachments.mock.calls[0][0][0].id;
    const secondId = mockUpsertAttachments.mock.calls[1][0][0].id;
    expect(firstId).toEqual(expect.any(String));
    expect(firstId.length).toBeGreaterThan(0);
    expect(secondId).toEqual(expect.any(String));
    expect(secondId).not.toBe(firstId);
  });

  it('should send the file name as the attachment description', async () => {
    const { result } = setup();

    act(() => result.current.handleTextFile(jsonFile()));
    await waitFor(() => expect(mockUpsertAttachments).toHaveBeenCalledTimes(1));

    expect(mockUpsertAttachments).toHaveBeenCalledWith([
      {
        id: expect.any(String),
        type: AttachmentType.textFile,
        description: 'rules.json',
        data: {
          file_id: 'file-abc',
          name: 'rules.json',
          mime_type: 'application/json',
          size: 10,
        },
      },
    ]);
  });

  it('should track the file as uploading until the upload settles', async () => {
    const uploadGate = Promise.withResolvers<void>();
    mockUpload.mockReturnValue(uploadGate.promise);
    const { result } = setup();

    act(() => result.current.handleTextFile(jsonFile()));
    expect(result.current.uploadingFileNames).toEqual(new Set(['rules.json']));

    await act(async () => uploadGate.resolve());
    expect(result.current.uploadingFileNames).toEqual(new Set());
  });

  it('should unstage the file when its pill is removed', async () => {
    const { result } = setup();

    act(() => result.current.handleTextFile(jsonFile()));
    await waitFor(() => expect(mockStagedAttachments).toHaveLength(1));

    act(() => result.current.handleRemoveAttachment(mockStagedAttachments[0]));

    expect(mockRemoveAttachment).toHaveBeenCalledWith(0);
  });

  it('should abort in-flight uploads when the conversation changes', async () => {
    const abortSignals: AbortSignal[] = [];
    mockUpload.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) => {
      if (abortSignal) abortSignals.push(abortSignal);
      return Promise.withResolvers<void>().promise;
    });
    const { result, rerender } = setup();

    act(() => result.current.handleTextFile(jsonFile()));
    expect(result.current.uploadingFileNames).toEqual(new Set(['rules.json']));

    // let the create promise resolve so the upload (and its abort signal) starts
    await act(async () => {});
    expect(abortSignals).toHaveLength(1);

    mockConversationId = 'conv-2';
    rerender();

    expect(abortSignals[0].aborted).toBe(true);
    expect(result.current.uploadingFileNames).toEqual(new Set());
  });

  it('should stage nothing when the file type is unsupported', async () => {
    const { result } = setup();

    await act(async () => result.current.handleTextFile(new File([new Uint8Array(3)], 'a.csv')));

    expect(mockUpsertAttachments).not.toHaveBeenCalled();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(result.current.uploadingFileNames).toEqual(new Set());
  });
});
