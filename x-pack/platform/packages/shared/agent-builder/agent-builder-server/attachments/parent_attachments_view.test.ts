/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { createParentAttachmentsView } from './parent_attachments_view';

const attachment = (overrides: Partial<VersionedAttachment> = {}): VersionedAttachment => ({
  id: 'a-1',
  type: 'text',
  active: true,
  current_version: 2,
  versions: [
    {
      version: 1,
      data: { content: 'v1' },
      created_at: '2026-01-01T00:00:00.000Z',
      content_hash: 'hash-v1',
      estimated_tokens: 1,
    },
    {
      version: 2,
      data: { content: 'v2' },
      created_at: '2026-01-02T00:00:00.000Z',
      content_hash: 'hash-v2',
      estimated_tokens: 1,
    },
  ],
  ...overrides,
});

const getTypeDefinition = jest.fn().mockReturnValue(undefined);

describe('createParentAttachmentsView', () => {
  it('reads the current version by default and an older one on request', () => {
    const view = createParentAttachmentsView([attachment()], { getTypeDefinition });

    expect(view.get('a-1')).toMatchObject({
      id: 'a-1',
      version: 2,
      data: { data: { content: 'v2' } },
    });
    expect(view.get('a-1', { version: 1 })).toMatchObject({ version: 1 });
    expect(view.get('missing')).toBeUndefined();
  });

  it('returns the stored record with all its versions', () => {
    const view = createParentAttachmentsView([attachment()], { getTypeDefinition });

    expect(view.getAttachmentRecord('a-1')?.versions).toHaveLength(2);
    expect(view.getAttachmentRecord('missing')).toBeUndefined();
  });

  it('lists only the active attachments', () => {
    const view = createParentAttachmentsView(
      [attachment(), attachment({ id: 'a-2', active: false })],
      { getTypeDefinition }
    );

    expect(view.getActive().map(({ id }) => id)).toEqual(['a-1']);
  });

  it('diffs two versions', () => {
    const view = createParentAttachmentsView([attachment()], { getTypeDefinition });

    expect(view.getDiff('a-1', 1, 2)).toMatchObject({ change_type: 'update' });
    expect(view.getDiff('missing', 1, 2)).toBeUndefined();
  });

  it('exposes no way to write', () => {
    const view = createParentAttachmentsView([attachment()], { getTypeDefinition });

    expect(Object.keys(view).sort()).toEqual([
      'get',
      'getActive',
      'getAttachmentRecord',
      'getDiff',
    ]);
  });

  it('does not share state with the attachments it was built from', () => {
    const source = attachment();
    const view = createParentAttachmentsView([source], { getTypeDefinition });

    source.description = 'changed after the read';

    expect(view.getAttachmentRecord('a-1')?.description).toBeUndefined();
  });
});
