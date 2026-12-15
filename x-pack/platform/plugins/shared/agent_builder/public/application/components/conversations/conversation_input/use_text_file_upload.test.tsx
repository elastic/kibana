/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { hashContent } from '@kbn/agent-builder-common/attachments';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import { queryKeys } from '../../../query_keys';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { readTextFile } from './read_text_file';
import { useTextFileUpload } from './use_text_file_upload';

jest.mock('../../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));
jest.mock('./read_text_file', () => ({ readTextFile: jest.fn() }));
jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => {
    throw new Error('A text file must not use the Agent Builder services');
  },
}));

const mockReportEvent = jest.fn();
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { analytics: { reportEvent: mockReportEvent } } }),
}));

const mockReadTextFile = jest.mocked(readTextFile);

const upsertAttachments = jest.fn();
const removeAttachments = jest.fn();
const addErrorToast = jest.fn();
const messageEditorController = {
  getPlaceholderNames: jest.fn(),
  removePlaceholderByName: jest.fn(),
  setPlaceholderAttachmentId: jest.fn(),
};

const setContext = ({
  conversationId = 'conv-1',
  attachments = [],
}: {
  conversationId?: string;
  attachments?: unknown[];
} = {}) =>
  jest.mocked(useConversationContext).mockReturnValue({
    conversationId,
    attachments,
    upsertAttachments,
    removeAttachments,
  } as never);

const notesAttachment = { type: 'text', data: { content: '# Hi', name: 'notes.md' } };

const createFile = (name = 'notes.md') => new File(['# Hi'], name, { type: '' });

let queryClient: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

const renderTextFileUpload = () =>
  renderHook(
    () =>
      useTextFileUpload({
        addErrorToast,
        messageEditorController: messageEditorController as never,
      }),
    { wrapper }
  );

describe('useTextFileUpload', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient();
    setContext();
    mockReadTextFile.mockResolvedValue({ status: 'done', content: '# Hi' });
    messageEditorController.getPlaceholderNames.mockReturnValue([]);
  });

  describe('paste', () => {
    it('shows the file as loading, then adds a text attachment with the content and the name', async () => {
      let finishRead: (result: { status: 'done'; content: string }) => void = () => {};
      mockReadTextFile.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
      const { result } = renderTextFileUpload();

      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      expect(result.current.loadingTextFileNames).toEqual(new Set(['notes.md']));
      expect(upsertAttachments).not.toHaveBeenCalled();

      await act(async () => finishRead({ status: 'done', content: '# Hi' }));

      expect(upsertAttachments).toHaveBeenCalledWith([
        { type: 'text', data: { content: '# Hi', name: 'notes.md' } },
      ]);
      expect(result.current.loadingTextFileNames.size).toBe(0);
    });

    it('adds an empty file with empty content', async () => {
      mockReadTextFile.mockResolvedValue({ status: 'done', content: '' });
      const { result } = renderTextFileUpload();

      act(() =>
        result.current.handlePasteTextFile?.(createFile('empty.txt'), 'empty.txt', 'text/plain')
      );
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());

      expect(upsertAttachments).toHaveBeenCalledWith([
        { type: 'text', data: { content: '', name: 'empty.txt' } },
      ]);
    });

    it('links the chip to the stored attachment when the conversation already has the same file', async () => {
      const storedData = { content: '# Hi', name: 'notes.md' };
      queryClient.setQueryData(queryKeys.conversations.byId('conv-1'), {
        attachments: [
          {
            id: 'stored-notes',
            type: 'text',
            current_version: 1,
            versions: [{ version: 1, data: storedData, content_hash: hashContent(storedData) }],
          },
        ],
      });
      const { result } = renderTextFileUpload();

      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());

      expect(messageEditorController.setPlaceholderAttachmentId).toHaveBeenCalledWith(
        'notes.md',
        'text',
        'stored-notes'
      );
    });

    it('does not link the chip of a new file', async () => {
      const { result } = renderTextFileUpload();

      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());

      expect(messageEditorController.setPlaceholderAttachmentId).not.toHaveBeenCalled();
    });

    it('shows the error and removes the chip when the file cannot be read', async () => {
      mockReadTextFile.mockResolvedValue({
        status: 'failed',
        message: 'The file must be UTF-8 text.',
        reason: 'invalid_content',
      });
      const { result } = renderTextFileUpload();

      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      await waitFor(() =>
        expect(addErrorToast).toHaveBeenCalledWith({
          title: 'The file must be UTF-8 text.',
          text: 'notes.md',
        })
      );
      expect(messageEditorController.removePlaceholderByName).toHaveBeenCalledWith(
        'notes.md',
        'text'
      );
      expect(upsertAttachments).not.toHaveBeenCalled();
      expect(result.current.loadingTextFileNames.size).toBe(0);
    });

    it('has no paste handler when attachments cannot be added', () => {
      jest.mocked(useConversationContext).mockReturnValue({ conversationId: 'conv-1' } as never);

      const { result } = renderTextFileUpload();

      expect(result.current.handlePasteTextFile).toBeUndefined();
    });
  });

  describe('removing a text file', () => {
    it('removes the chip and the attachment', async () => {
      const { result, rerender } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());
      setContext({
        attachments: [notesAttachment],
      });
      rerender();

      act(() => result.current.handleRemoveTextFile('notes.md'));

      expect(messageEditorController.removePlaceholderByName).toHaveBeenCalledWith(
        'notes.md',
        'text'
      );
      expect(removeAttachments).toHaveBeenCalledWith([notesAttachment]);
    });

    it('while reading drops the late result', async () => {
      let finishRead: (result: { status: 'done'; content: string }) => void = () => {};
      mockReadTextFile.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
      const { result } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      act(() => result.current.handleRemoveTextFile('notes.md'));
      await act(async () => finishRead({ status: 'done', content: '# Hi' }));

      expect(result.current.loadingTextFileNames.size).toBe(0);
      expect(upsertAttachments).not.toHaveBeenCalled();
    });
  });

  describe('handleAfterInput', () => {
    it('removes the attachment of a chip that was deleted from the text', async () => {
      const { result, rerender } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());
      setContext({
        attachments: [notesAttachment],
      });
      rerender();
      messageEditorController.getPlaceholderNames.mockReturnValue([]);

      act(() => result.current.handleAfterInput());

      expect(messageEditorController.getPlaceholderNames).toHaveBeenCalledWith('text');
      expect(removeAttachments).toHaveBeenCalledWith([notesAttachment]);
    });

    it('keeps the attachment of a chip that is still in the text', async () => {
      const { result, rerender } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());
      setContext({
        attachments: [notesAttachment],
      });
      rerender();
      messageEditorController.getPlaceholderNames.mockReturnValue(['notes.md']);

      act(() => result.current.handleAfterInput());

      expect(removeAttachments).not.toHaveBeenCalled();
    });

    it('keeps a named text attachment that did not come from a paste', () => {
      setContext({
        attachments: [{ type: 'text', data: { content: 'x', name: 'from-other-feature.txt' } }],
      });
      const { result } = renderTextFileUpload();

      act(() => result.current.handleAfterInput());

      expect(removeAttachments).not.toHaveBeenCalled();
    });

    it('cancels a read when its chip was deleted', () => {
      mockReadTextFile.mockReturnValueOnce(new Promise(() => {}));
      const { result } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      act(() => result.current.handleAfterInput());

      expect(result.current.loadingTextFileNames.size).toBe(0);
    });
  });

  describe('adopt', () => {
    it('lets a deleted chip remove a text file that came back into the composer', () => {
      setContext({ attachments: [notesAttachment] });
      messageEditorController.getPlaceholderNames.mockReturnValue(['notes.md']);
      const { result } = renderTextFileUpload();

      act(() => result.current.adopt([notesAttachment]));
      messageEditorController.getPlaceholderNames.mockReturnValue([]);
      act(() => result.current.handleAfterInput());

      expect(removeAttachments).toHaveBeenCalledWith([notesAttachment]);
    });

    it('does not adopt a text file without a chip, so a text from another feature stays', () => {
      const hostAttachment = { type: 'text', data: { content: 'x', name: 'host.txt' } };
      setContext({ attachments: [hostAttachment] });
      messageEditorController.getPlaceholderNames.mockReturnValue([]);
      const { result } = renderTextFileUpload();

      act(() => result.current.adopt([hostAttachment]));
      act(() => result.current.handleAfterInput());

      expect(removeAttachments).not.toHaveBeenCalled();
    });

    it('keeps an adopted text file whose chip is still in the text', () => {
      setContext({ attachments: [notesAttachment] });
      messageEditorController.getPlaceholderNames.mockReturnValue(['notes.md']);
      const { result } = renderTextFileUpload();

      act(() => result.current.adopt([notesAttachment]));
      act(() => result.current.handleAfterInput());

      expect(removeAttachments).not.toHaveBeenCalled();
    });

    it('keeps the attachments it was not given, and ignores other kinds and groups', () => {
      const hostAttachment = { type: 'text', data: { content: 'x', name: 'host.txt' } };
      setContext({ attachments: [hostAttachment, notesAttachment] });
      messageEditorController.getPlaceholderNames.mockReturnValue(['notes.md']);
      const { result } = renderTextFileUpload();

      act(() =>
        result.current.adopt([
          notesAttachment,
          { type: 'binary', origin: 'file-1', description: 'invoice.pdf' },
          { id: 'group-1', items: [] } as never,
        ])
      );
      messageEditorController.getPlaceholderNames.mockReturnValue([]);
      act(() => result.current.handleAfterInput());

      expect(removeAttachments).toHaveBeenCalledTimes(1);
      expect(removeAttachments).toHaveBeenCalledWith([notesAttachment]);
    });
  });

  describe('telemetry', () => {
    // The browser gives a .md file no type, so the events carry the type from the extension.
    const fileInfo = { mime_type: 'text/markdown', file_size: 4 };

    it('reports the added file and the successful read, without the name or the content', async () => {
      const { result } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
      await waitFor(() => expect(upsertAttachments).toHaveBeenCalled());

      expect(mockReportEvent.mock.calls).toEqual([
        [AGENT_BUILDER_EVENT_TYPES.FileAdded, fileInfo],
        [AGENT_BUILDER_EVENT_TYPES.FileUploadFinished, { ...fileInfo, outcome: 'success' }],
      ]);
      const sent = JSON.stringify(mockReportEvent.mock.calls);
      expect(sent).not.toContain('notes');
      expect(sent).not.toContain('# Hi');
    });

    it.each(['invalid_content', 'text_too_long'] as const)(
      'reports a failed read with the reason %s',
      async (reason) => {
        mockReadTextFile.mockResolvedValue({ status: 'failed', message: 'Error', reason });
        const { result } = renderTextFileUpload();
        act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));
        await waitFor(() => expect(addErrorToast).toHaveBeenCalled());

        expect(mockReportEvent).toHaveBeenLastCalledWith(
          AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
          { ...fileInfo, outcome: 'failed', reason }
        );
      }
    );

    it('reports a file removed while it is read as cancelled', async () => {
      let finishRead: (result: { status: 'done'; content: string }) => void = () => {};
      mockReadTextFile.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
      const { result } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      act(() => result.current.handleRemoveTextFile('notes.md'));
      await act(async () => finishRead({ status: 'done', content: '# Hi' }));

      expect(mockReportEvent).toHaveBeenCalledTimes(2);
      expect(mockReportEvent).toHaveBeenLastCalledWith(
        AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
        { ...fileInfo, outcome: 'cancelled' }
      );
    });
  });

  describe('leaving', () => {
    it('forgets the reads in flight when the conversation changes', async () => {
      let finishRead: (result: { status: 'done'; content: string }) => void = () => {};
      mockReadTextFile.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
      const { result, rerender } = renderTextFileUpload();
      act(() => result.current.handlePasteTextFile?.(createFile(), 'notes.md', 'text/markdown'));

      setContext({ conversationId: 'conv-2' });
      rerender();
      await act(async () => finishRead({ status: 'done', content: '# Hi' }));

      expect(result.current.loadingTextFileNames.size).toBe(0);
      expect(upsertAttachments).not.toHaveBeenCalled();
      expect(mockReportEvent).toHaveBeenLastCalledWith(
        AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
        { mime_type: 'text/markdown', file_size: 4, outcome: 'cancelled' }
      );
    });
  });
});
