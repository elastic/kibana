/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import { createTextAttachmentType } from './text';

const toSurfaceText = async (content: string) => {
  const composition = await createTextAttachmentType().toSurfaceComposition?.(
    { id: 'text-1', type: AttachmentType.text, data: { content } },
    { request: httpServerMock.createKibanaRequest(), spaceId: 'default', agentId: 'agent-1' }
  );

  return composition?.body.map((node) => (node.type === 'markdown' ? node.text : undefined));
};

describe('text attachment type', () => {
  describe('getAgentDescription', () => {
    it('tells the agent it can set the file name for a download', () => {
      const description = createTextAttachmentType().getAgentDescription?.() ?? '';

      expect(description).toContain('"name"');
      expect(description).toContain('report.md');
    });
  });

  describe('validate', () => {
    const validate = (input: unknown) => createTextAttachmentType().validate(input);

    it('accepts a file name and keeps it', async () => {
      const data = { content: '# Notes', name: 'notes.md' };
      expect(await validate(data)).toEqual({ valid: true, data });
    });

    it('accepts content without a file name', async () => {
      const data = { content: '# Notes' };
      expect(await validate(data)).toEqual({ valid: true, data });
    });

    it('rejects a file name longer than 1024 characters', async () => {
      const result = await validate({ content: '# Notes', name: 'a'.repeat(1025) });
      expect(result.valid).toBe(false);
    });
  });

  describe('toSurfaceComposition', () => {
    it('shows the content as written, in a code block', async () => {
      expect(await toSurfaceText('**not bold**\n# not a heading')).toEqual([
        '```\n**not bold**\n# not a heading\n```',
      ]);
    });

    it('uses a fence longer than any backtick run in the content', async () => {
      expect(await toSurfaceText('before\n```\ninside\n```\nafter')).toEqual([
        '````\nbefore\n```\ninside\n```\nafter\n````',
      ]);
    });
  });
});
