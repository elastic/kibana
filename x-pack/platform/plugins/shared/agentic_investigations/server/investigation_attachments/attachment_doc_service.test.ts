/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InvestigationAttachmentDocService } from './attachment_doc_service';
import { InvestigationAttachmentConflictError } from './errors';
import { createInMemoryStorage } from './in_memory_storage.mock';

interface ListDocument {
  spaceId: string;
  conversationId: string;
  items: string[];
}

const SPACE_ID = 'default';
const CONVERSATION_ID = 'conv-1';
const ID = 'doc-1';

const stored = (items: string[]): ListDocument => ({
  spaceId: SPACE_ID,
  conversationId: CONVERSATION_ID,
  items,
});

const setup = () => {
  const storage = createInMemoryStorage<ListDocument>();
  const service = new InvestigationAttachmentDocService<ListDocument>({ type: 'list', storage });
  const addItem = (item: string) =>
    service.upsert({
      id: ID,
      mutate: (current) => stored([...(current?.items ?? []), item]),
    });
  return { storage, service, addItem };
};

const shardUnavailable = () =>
  Object.assign(new Error('no_shard_available_action_exception'), {
    statusCode: 503,
    body: { error: { type: 'no_shard_available_action_exception' } },
  });

describe('InvestigationAttachmentDocService reads by id', () => {
  it('sees a write that is not searchable yet', async () => {
    const { storage, service } = setup();
    storage.put(ID, stored(['a']), { refresh: false });

    await expect(service.get(ID, SPACE_ID)).resolves.toEqual({ ...stored(['a']), id: ID });
    expect(storage.search).not.toHaveBeenCalled();
  });

  it('updates a document another writer created before it was searchable', async () => {
    const { storage, addItem } = setup();
    storage.put(ID, stored(['a']), { refresh: false });

    const { written, previous } = await addItem('b');

    expect(written.items).toEqual(['a', 'b']);
    expect(previous?.items).toEqual(['a']);
    // One read, one versioned write: no create that loses to the existing document.
    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(storage.index).toHaveBeenCalledTimes(1);
    expect(storage.index).toHaveBeenCalledWith(
      expect.objectContaining({ id: ID, if_seq_no: 1, if_primary_term: 1 })
    );
  });

  it('keeps both writes when a concurrent writer wins the version check', async () => {
    const { storage, addItem } = setup();
    storage.put(ID, stored(['a']));
    const index = jest.mocked(storage.index);
    const write = index.getMockImplementation();
    if (!write) {
      throw new Error('the in-memory storage has no index implementation');
    }
    // Another writer lands between this read and this write; its write is not searchable yet.
    index.mockImplementationOnce(async (request) => {
      storage.put(ID, stored(['a', 'other']), { refresh: false });
      return write(request);
    });

    const { written } = await addItem('b');

    expect(written.items).toEqual(['a', 'other', 'b']);
    expect(storage.entries.get(ID)?.source.items).toEqual(['a', 'other', 'b']);
  });

  it('gives up after the last attempt loses the version check', async () => {
    const { storage, addItem } = setup();
    storage.put(ID, stored(['a']));
    jest
      .mocked(storage.index)
      .mockRejectedValue(Object.assign(new Error('conflict'), { statusCode: 409 }));

    await expect(addItem('b')).rejects.toBeInstanceOf(InvestigationAttachmentConflictError);
    expect(storage.index).toHaveBeenCalledTimes(3);
  });

  it('reads a missing document or index as absent', async () => {
    const { service } = setup();

    await expect(service.get(ID, SPACE_ID)).resolves.toBeUndefined();
  });

  it('hides a document of another space', async () => {
    const { storage, service } = setup();
    storage.put(ID, { ...stored(['a']), spaceId: 'other' }, { refresh: false });

    await expect(service.get(ID, SPACE_ID)).resolves.toBeUndefined();
  });

  it('retries while no shard can answer, then reads', async () => {
    jest.useFakeTimers();
    try {
      const { storage, service } = setup();
      storage.put(ID, stored(['a']), { refresh: false });
      jest.mocked(storage.get).mockRejectedValueOnce(shardUnavailable());

      const read = service.get(ID, SPACE_ID);
      await jest.advanceTimersByTimeAsync(200);

      await expect(read).resolves.toEqual({ ...stored(['a']), id: ID });
      expect(storage.get).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('rethrows other read errors', async () => {
    const { storage, service } = setup();
    jest
      .mocked(storage.get)
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { statusCode: 403 }));

    await expect(service.get(ID, SPACE_ID)).rejects.toThrow('forbidden');
  });

  it('reverts a create whose document is not searchable yet', async () => {
    const { storage, service } = setup();
    const written = await service.upsert({ id: ID, mutate: () => stored(['a']) });
    // The write is visible to a real-time get only, as before the next refresh.
    storage.put(ID, stored(['a']), { refresh: false });
    jest.mocked(storage.delete).mockClear();

    await service.revert({ written: written.written });

    expect(storage.delete).toHaveBeenCalledWith({ id: ID, if_seq_no: 2, if_primary_term: 1 });
    expect(storage.entries.has(ID)).toBe(false);
  });
});
