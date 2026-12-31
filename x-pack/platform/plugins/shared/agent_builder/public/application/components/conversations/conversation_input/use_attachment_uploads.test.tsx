/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PropsWithChildren } from 'react';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import { FakeConversationProvider } from '../../../__storybook__/fake_conversation_provider';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import type { PlaceholderKind } from './message_editor/attachment_placeholder';
import { readTextFile } from './read_text_file';
import { uploadBinary } from './upload_binary';
import { processImageFile } from './upload_image';
import { useAttachmentUploads } from './use_attachment_uploads';

jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    filesClient: {},
    binaryFilesClient: {},
  }),
}));
const mockReportEvent = jest.fn();
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { analytics: { reportEvent: mockReportEvent } } }),
}));
jest.mock('../../../hooks/use_conversation', () => ({ useAgentId: () => 'agent-1' }));
jest.mock('../../../hooks/use_supported_binary_types', () => ({
  useSupportedBinaryTypes: () => ['application/pdf'],
}));
jest.mock('./read_text_file', () => ({ readTextFile: jest.fn() }));
jest.mock('./upload_binary', () => ({ uploadBinary: jest.fn() }));
jest.mock('./upload_image', () => ({
  ...jest.requireActual('./upload_image'),
  processImageFile: jest.fn(),
}));

const addErrorToast = jest.fn();
const chips: Record<PlaceholderKind, string[]> = { image: [], binary: [], text: [] };
const messageEditorController = {
  getPlaceholderNames: (kind: PlaceholderKind) => chips[kind],
  removePlaceholderByName: jest.fn(),
  setPlaceholderAttachmentId: jest.fn(),
};

const createFile = (name: string, type = '') => new File(['x'], name, { type });

const getNames = (attachments: ConversationAttachment[] = []): string[] =>
  attachments.map((attachment) => {
    if ('items' in attachment) return attachment.label;
    if (attachment.type === 'binary') return attachment.description ?? '';
    return (attachment.data as { name?: string }).name ?? '';
  });

const renderUploads = ({
  modelSupportsImages = true,
  inFlightAttachments = [],
}: { modelSupportsImages?: boolean; inFlightAttachments?: ConversationAttachment[] } = {}) => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>
      <FakeConversationProvider conversationId="conv-1">{children}</FakeConversationProvider>
    </QueryClientProvider>
  );
  return renderHook(
    () => ({
      uploads: useAttachmentUploads({
        addErrorToast,
        messageEditorController: messageEditorController as never,
        modelSupportsImages,
        inFlightAttachments,
      }),
      attachments: useConversationContext().attachments,
      upsertAttachments: useConversationContext().upsertAttachments,
    }),
    { wrapper }
  );
};

type Rendered = ReturnType<typeof renderUploads>['result'];

const paste = (result: Rendered, files: File[]) => {
  act(() => {
    for (const file of files) {
      const name = result.current.uploads.handlePasteFile(file);
      const kind: PlaceholderKind = file.type === 'application/pdf' ? 'binary' : 'text';
      if (name) chips[file.type.startsWith('image/') ? 'image' : kind].push(name);
    }
  });
};

const deleteChips = (result: Rendered, names: string[]) => {
  for (const kind of Object.keys(chips) as PlaceholderKind[]) {
    chips[kind] = chips[kind].filter((name) => !names.includes(name));
  }
  act(() => result.current.uploads.handleAfterInput());
};

const mockCreateObjectURL = jest.fn((file: File) => `blob:${file.name}`);
const mockRevokeObjectURL = jest.fn();

class MockURL extends URL {
  static createObjectURL = mockCreateObjectURL;
  static revokeObjectURL = mockRevokeObjectURL;
}

describe('useAttachmentUploads', () => {
  const RealURL = global.URL;

  beforeAll(() => {
    Object.defineProperty(global, 'URL', { value: MockURL, writable: true });
  });

  afterAll(() => {
    Object.defineProperty(global, 'URL', { value: RealURL, writable: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    chips.image = [];
    chips.binary = [];
    chips.text = [];
    jest.mocked(readTextFile).mockResolvedValue({ status: 'done', content: 'x' });
    jest.mocked(uploadBinary).mockImplementation(async ({ name }) => ({
      status: 'done',
      fileId: `file-${name}`,
    }));
    jest.mocked(processImageFile).mockImplementation(async ({ name, upsertAttachments }) => {
      upsertAttachments([{ type: 'image', data: { file_id: `file-${name}`, name } }]);
      return true;
    });
  });

  it('lets the chips drop the PDFs and text files that came back into the composer, and keeps the rest', async () => {
    const { result } = renderUploads();
    const pdf = { type: 'binary', origin: 'file-1', description: 'a.pdf' };
    const notes = { type: 'text', data: { content: 'x', name: 'b.md' } };
    const hostText = { type: 'text', data: { content: 'x', name: 'host.md' } };
    act(() => result.current.upsertAttachments?.([pdf, notes, hostText]));
    chips.binary = ['a.pdf'];
    chips.text = ['b.md'];

    act(() => result.current.uploads.adoptAttachments([pdf, notes, hostText]));
    deleteChips(result, ['a.pdf', 'b.md']);

    await waitFor(() => expect(result.current.attachments).toEqual([hostText]));
  });

  it('accepts PDFs and adds them next to text files, in paste order', async () => {
    const { result } = renderUploads();

    expect(result.current.uploads.acceptedFileMimeTypes).toContain('application/pdf');
    paste(result, [createFile('a.pdf', 'application/pdf'), createFile('b.md')]);
    await waitFor(() => expect(result.current.attachments).toHaveLength(2));

    expect(uploadBinary).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.pdf' }));
    expect(getNames(result.current.attachments)).toEqual(['a.pdf', 'b.md']);
  });

  it('gives a file the name of one that is being answered, without a number', async () => {
    const sent = { type: 'text', data: { content: 'x', name: 'notes.md' } };
    const { result } = renderUploads({ inFlightAttachments: [sent] });
    act(() => result.current.upsertAttachments?.([sent]));

    paste(result, [createFile('notes.md')]);
    await waitFor(() => expect(result.current.attachments).toHaveLength(2));

    expect(getNames(result.current.attachments)).toEqual(['notes.md', 'notes.md']);
  });

  it('numbers a file whose name another file in the input already has', async () => {
    const { result } = renderUploads();
    act(() =>
      result.current.upsertAttachments?.([
        { type: 'text', data: { content: 'x', name: 'notes.md' } },
      ])
    );

    paste(result, [createFile('notes.md')]);
    await waitFor(() => expect(result.current.attachments).toHaveLength(2));

    expect(getNames(result.current.attachments)).toEqual(['notes.md', 'notes 2.md']);
  });

  describe('deleting several chips in one input event', () => {
    it('removes exactly those text files', async () => {
      const { result } = renderUploads();
      paste(result, [createFile('a.md'), createFile('b.txt'), createFile('c.csv')]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(3));

      deleteChips(result, ['a.md', 'b.txt']);

      expect(getNames(result.current.attachments)).toEqual(['c.csv']);
    });

    it('removes exactly those PDFs', async () => {
      const { result } = renderUploads();
      const pdf = (name: string) => createFile(name, 'application/pdf');
      paste(result, [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(3));

      deleteChips(result, ['a.pdf', 'b.pdf']);

      expect(getNames(result.current.attachments)).toEqual(['c.pdf']);
    });

    it('removes exactly those files when images and text files are mixed', async () => {
      const { result } = renderUploads();
      paste(result, [createFile('a.png', 'image/png'), createFile('b.md'), createFile('c.md')]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(3));

      deleteChips(result, ['a.png', 'b.md']);

      expect(getNames(result.current.attachments)).toEqual(['c.md']);
    });
  });

  describe('the limit of 10 files in one batch', () => {
    it('counts a finished file that only its chip shows yet', () => {
      // The upload ended, so it is not in flight, and the attachment comes with the next render.
      chips.text = ['notes.md'];
      jest.mocked(readTextFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();

      let label: string | undefined;
      act(() => {
        label = result.current.uploads.handlePasteFile(createFile('notes.md'));
      });

      expect(label).toBe('notes 2.md');
    });

    it('still counts the earlier files when React re-renders in the middle of the batch', () => {
      jest.mocked(readTextFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();
      // A drop focuses the editor for its first chip, and the focus re-renders before the rest.
      const { handlePasteFile } = result.current.uploads;
      const files = Array.from({ length: 11 }, (_, i) => createFile(`n${i}.md`));

      act(() => {
        handlePasteFile(files[0]);
      });
      let labels: Array<string | undefined> = [];
      act(() => {
        labels = files.slice(1).map((file) => handlePasteFile(file));
      });

      expect(labels.filter(Boolean)).toHaveLength(9);
      expect(labels[9]).toBeUndefined();
      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'You can attach up to 10 files per message.',
        text: 'n10.md',
      });
    });
  });

  describe('telemetry', () => {
    it('reports an added image, PDF and text file with their types', async () => {
      const { result } = renderUploads();

      paste(result, [
        createFile('a.png', 'image/png'),
        createFile('b.pdf', 'application/pdf'),
        createFile('c.md'),
      ]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(3));

      const added = mockReportEvent.mock.calls.filter(
        ([type]) => type === AGENT_BUILDER_EVENT_TYPES.FileAdded
      );
      expect(added).toEqual([
        [AGENT_BUILDER_EVENT_TYPES.FileAdded, { mime_type: 'image/png', file_size: 1 }],
        [AGENT_BUILDER_EVENT_TYPES.FileAdded, { mime_type: 'application/pdf', file_size: 1 }],
        [AGENT_BUILDER_EVENT_TYPES.FileAdded, { mime_type: 'text/markdown', file_size: 1 }],
      ]);
    });

    it('reports the 11th file as too many', () => {
      const { result } = renderUploads();
      const pdfs = Array.from({ length: 11 }, (_, i) => createFile(`${i}.pdf`, 'application/pdf'));

      paste(result, pdfs);

      expect(mockReportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
        reason: 'too_many',
        mime_type: 'application/pdf',
        file_size: 1,
      });
    });

    it('reports an unsupported file', () => {
      const { result } = renderUploads();

      act(() => result.current.uploads.handleUnsupportedFile(createFile('a.docx', 'x/docx')));

      expect(mockReportEvent.mock.calls).toEqual([
        [
          AGENT_BUILDER_EVENT_TYPES.FileRejected,
          { reason: 'invalid_type', mime_type: 'x/docx', file_size: 1 },
        ],
      ]);
    });
  });

  describe('when the selected model cannot read images', () => {
    it('refuses the image with a toast and reports it', () => {
      const { result } = renderUploads({ modelSupportsImages: false });

      let label: string | undefined = 'not called';
      act(() => {
        label = result.current.uploads.handlePasteFile(createFile('a.png', 'image/png'));
      });

      expect(label).toBeUndefined();
      expect(processImageFile).not.toHaveBeenCalled();
      expect(addErrorToast).toHaveBeenCalledTimes(1);
      expect(addErrorToast).toHaveBeenCalledWith({
        title: "The selected model doesn't support images.",
      });
      expect(mockReportEvent.mock.calls).toEqual([
        [
          AGENT_BUILDER_EVENT_TYPES.FileRejected,
          { reason: 'model_unsupported', mime_type: 'image/png', file_size: 1 },
        ],
      ]);
    });

    it('refuses an unsupported image type for its type, not for the model', () => {
      const { result } = renderUploads({ modelSupportsImages: false });

      act(() => {
        result.current.uploads.handlePasteFile(createFile('anim.gif', 'image/gif'));
      });

      expect(addErrorToast).toHaveBeenCalledWith({
        title: 'Only PNG and JPEG images are supported.',
      });
      expect(mockReportEvent.mock.calls).toEqual([
        [
          AGENT_BUILDER_EVENT_TYPES.FileRejected,
          { reason: 'invalid_type', mime_type: 'image/gif', file_size: 1 },
        ],
      ]);
    });

    it('still accepts PDFs and text files', async () => {
      const { result } = renderUploads({ modelSupportsImages: false });

      paste(result, [createFile('a.pdf', 'application/pdf'), createFile('b.md')]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(2));

      expect(addErrorToast).not.toHaveBeenCalled();
    });
  });

  describe('removeAllImages', () => {
    it('removes added and uploading images with their chips, and keeps other files', async () => {
      const signals = new Map<string, AbortSignal | undefined>();
      jest
        .mocked(processImageFile)
        .mockImplementation(({ name, upsertAttachments, abortSignal }) => {
          signals.set(name, abortSignal);
          if (name === 'slow.png') return new Promise(() => {});
          upsertAttachments([{ id: name, type: 'image', data: { name, file_id: `file-${name}` } }]);
          return Promise.resolve(true);
        });
      const { result } = renderUploads();

      paste(result, [
        createFile('done.png', 'image/png'),
        createFile('slow.png', 'image/png'),
        createFile('b.md'),
      ]);
      await waitFor(() =>
        expect(getNames(result.current.attachments).sort()).toEqual(['b.md', 'done.png'])
      );

      let removed = false;
      act(() => {
        removed = result.current.uploads.removeAllImages();
      });

      expect(removed).toBe(true);
      expect(getNames(result.current.attachments)).toEqual(['b.md']);
      expect(result.current.uploads.uploadingPreviews.size).toBe(0);
      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:slow.png');
      expect(signals.get('slow.png')?.aborted).toBe(true);
      expect(messageEditorController.removePlaceholderByName).toHaveBeenCalledWith(
        'done.png',
        'image'
      );
      expect(messageEditorController.removePlaceholderByName).toHaveBeenCalledWith(
        'slow.png',
        'image'
      );
    });

    it('returns false and changes nothing when there is no image', async () => {
      const { result } = renderUploads();
      paste(result, [createFile('b.md')]);
      await waitFor(() => expect(result.current.attachments).toHaveLength(1));

      let removed = true;
      act(() => {
        removed = result.current.uploads.removeAllImages();
      });

      expect(removed).toBe(false);
      expect(result.current.attachments).toHaveLength(1);
    });
  });

  describe('many images in one paste', () => {
    it('accepts 10 images and rejects the rest with a toast', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();
      const images = Array.from({ length: 11 }, (_, i) => createFile(`${i}.png`, 'image/png'));

      paste(result, images);

      expect(processImageFile).toHaveBeenCalledTimes(10);
      expect(chips.image).toHaveLength(10);
      expect(addErrorToast).toHaveBeenCalledTimes(1);
    });

    it('refuses a GIF before its chip is added, so the rest of the batch is not attached', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();

      let label: string | undefined = 'not called';
      act(() => {
        label = result.current.uploads.handlePasteFile(createFile('anim.gif', 'image/gif'));
      });

      expect(label).toBeUndefined();
      expect(processImageFile).not.toHaveBeenCalled();
      expect(addErrorToast).toHaveBeenCalledTimes(1);
    });

    it('does not count the images of the message being answered for the names or the limit', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const sentImages: ConversationAttachment[] = Array.from({ length: 10 }, (_, index) => ({
        type: 'image',
        data: { file_id: `file-${index}`, name: index === 0 ? 'a.png' : `sent-${index}.png` },
      }));
      const { result } = renderUploads({ inFlightAttachments: sentImages });
      act(() => result.current.upsertAttachments?.(sentImages));

      paste(result, [createFile('a.png', 'image/png')]);

      expect(chips.image).toEqual(['a.png']);
      expect(addErrorToast).not.toHaveBeenCalled();
    });

    it('cancels an uploading image: aborts the upload and drops its chip', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();
      paste(result, [createFile('a.png', 'image/png')]);
      expect([...result.current.uploads.uploadingPreviews.keys()]).toEqual(['a.png']);
      const [{ abortSignal }] = jest.mocked(processImageFile).mock.calls[0];

      act(() => result.current.uploads.handleRemoveUploadingImage('a.png'));

      expect(abortSignal?.aborted).toBe(true);
      expect(messageEditorController.removePlaceholderByName).toHaveBeenCalledWith(
        'a.png',
        'image'
      );
      expect(result.current.uploads.uploadingPreviews.size).toBe(0);
    });

    it('previews an uploading image right after it is pasted and releases the preview when cancelled', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();

      paste(result, [createFile('a.png', 'image/png')]);

      expect(result.current.uploads.uploadingPreviews.get('a.png')).toBe('blob:a.png');

      act(() => result.current.uploads.handleRemoveUploadingImage('a.png'));

      expect(result.current.uploads.uploadingPreviews.size).toBe(0);
      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:a.png');
    });

    it('releases the preview when the upload finishes', async () => {
      const { result } = renderUploads();

      paste(result, [createFile('a.png', 'image/png')]);

      await waitFor(() => expect(result.current.uploads.uploadingPreviews.size).toBe(0));
      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:a.png');
    });

    it('releases the previews on unmount', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result, unmount } = renderUploads();
      paste(result, [createFile('a.png', 'image/png')]);

      unmount();

      expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:a.png');
    });

    it('gives 2 images with the same name their own names and uploads', () => {
      jest.mocked(processImageFile).mockReturnValue(new Promise(() => {}));
      const { result } = renderUploads();

      paste(result, [createFile('a.png', 'image/png'), createFile('a.png', 'image/png')]);

      expect(chips.image).toEqual(['a.png', 'a 2.png']);
      expect(jest.mocked(processImageFile).mock.calls.map(([{ name }]) => name)).toEqual([
        'a.png',
        'a 2.png',
      ]);
    });
  });
});
