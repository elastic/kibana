/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { messageActions } from './message_actions';

const USER = 'https://graph.microsoft.com/v1.0/users/analyst%40contoso.com';
const MAILBOX = 'analyst@contoso.com';
// A Graph message id: URL-safe base64 with '=' padding, '-' and '_'.
const MESSAGE_ID = 'AAMkAGI2THVSAAA-_x=';
const ENCODED_ID = 'AAMkAGI2THVSAAA-_x%3D';

const moved = {
  id: 'AAMkNEW=',
  subject: 'Invoice',
  from: { emailAddress: { address: 'attacker@evil.com' } },
  receivedDateTime: '2026-12-01T10:00:00Z',
  parentFolderId: 'junk-folder-id',
  internetMessageId: '<abc@evil.com>',
  body: { contentType: 'html', content: '<p>large</p>' },
};

describe('message actions', () => {
  const mockClient = { get: jest.fn(), post: jest.fn(), patch: jest.fn() };
  const ctx = { client: mockClient, log: { debug: jest.fn() } } as unknown as ActionContext;
  const parse = (action: keyof typeof messageActions, input: unknown) =>
    messageActions[action].input.safeParse(input);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('input rules', () => {
    it('rejects a missing mailbox, a blank id and a dot segment', () => {
      expect(parse('getMessage', { messageId: MESSAGE_ID }).success).toBe(false);
      expect(parse('getMessage', { mailbox: MAILBOX, messageId: '   ' }).success).toBe(false);
      expect(parse('getMessage', { mailbox: '..', messageId: MESSAGE_ID }).success).toBe(false);
      expect(parse('getMessage', { mailbox: MAILBOX, messageId: 'x'.repeat(1025) }).success).toBe(
        false
      );
    });

    it('bounds top to 1-1000', () => {
      expect(parse('listMessages', { mailbox: MAILBOX, top: 1000 }).success).toBe(true);
      expect(parse('listMessages', { mailbox: MAILBOX, top: 1001 }).success).toBe(false);
      expect(parse('searchMessages', { mailbox: MAILBOX, query: 'x', top: 0 }).success).toBe(false);
    });

    it('rejects unknown fields on state-changing actions', () => {
      expect(
        parse('moveMessage', {
          mailbox: MAILBOX,
          messageId: MESSAGE_ID,
          destinationId: 'junkemail',
          permanent: true,
        }).success
      ).toBe(false);
    });
  });

  describe('searchMessages', () => {
    it('quotes the KQL query, escapes inner quotes and searches one folder', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [{ id: 'm1' }] } });
      const input = messageActions.searchMessages.input.parse({
        mailbox: MAILBOX,
        query: 'subject:"reset your password"',
        folderId: 'inbox',
      });
      const result = await messageActions.searchMessages.handler(ctx, input);
      expect(result).toEqual({ value: [{ id: 'm1' }] });
      const [url, { params }] = mockClient.get.mock.calls[0];
      expect(url).toBe(`${USER}/mailFolders/inbox/messages`);
      expect(params.$search).toBe('"subject:\\"reset your password\\""');
      expect(params.$top).toBe(10);
      expect(params.$filter).toBeUndefined();
      expect(params.$orderby).toBeUndefined();
    });
  });

  describe('next pages', () => {
    const GRAPH = 'https://graph.microsoft.com/v1.0';
    const link = (path: string, cursor = '$skip=10') => `${GRAPH}${path}?${cursor}`;

    it.each([
      ['searchMessages', { query: 'invoice' }, `${USER}/messages`],
      ['listMessages', { folderId: 'inbox' }, `${USER}/mailFolders/inbox/messages`],
      ['listAttachments', { messageId: 'm1' }, `${USER}/messages/m1/attachments`],
    ] as const)('%s asks its own collection for the next page', async (name, input, url) => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      const action = messageActions[name];
      const parsed = action.input.parse({
        mailbox: 'analyst@contoso.com',
        ...input,
        nextLink: link('/users/other/chats/c1/messages'),
      });
      await action.handler(ctx, parsed as never);
      expect(mockClient.get.mock.calls[0][0]).toBe(url);
      expect(mockClient.get.mock.calls[0][1].params).toEqual(
        expect.objectContaining({ $skip: '10' })
      );
    });

    it('listMessages keeps its own projection when the link asks for more', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      await messageActions.listMessages.handler(ctx, {
        mailbox: 'analyst@contoso.com',
        top: 1,
        nextLink: link('/users/analyst%40contoso.com/messages', '$skip=1&$select=id,body'),
      });
      const params = mockClient.get.mock.calls[0][1].params;
      expect(params.$select).not.toMatch(/(^|,)body(,|$)/);
      expect(params.$skip).toBe('1');
    });

    it('refuses a nextLink of another host or without a paging position, with no request', async () => {
      const base = { mailbox: 'analyst@contoso.com', messageId: 'm1', top: 10 };
      for (const nextLink of [
        'https://evil.example/v1.0/users/u1/messages/m1/attachments?$skip=1',
        `${GRAPH}/users/u1/messages?$select=id,body`,
      ]) {
        await expect(
          messageActions.listAttachments.handler(ctx, { ...base, nextLink })
        ).rejects.toThrow('nextLink must be');
      }
      expect(mockClient.get).not.toHaveBeenCalled();
    });
  });

  describe('listMessages', () => {
    it('sorts by receivedDateTime desc when neither filter nor orderby is given', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      await messageActions.listMessages.handler(
        ctx,
        messageActions.listMessages.input.parse({ mailbox: MAILBOX })
      );
      const [url, { params }] = mockClient.get.mock.calls[0];
      expect(url).toBe(`${USER}/messages`);
      expect(params.$orderby).toBe('receivedDateTime desc');
    });

    it('sends no default sort next to a filter', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      const input = messageActions.listMessages.input.parse({
        mailbox: MAILBOX,
        folderId: 'junkemail',
        filter: "from/emailAddress/address eq 'attacker@evil.com'",
      });
      await messageActions.listMessages.handler(ctx, input);
      const [url, { params }] = mockClient.get.mock.calls[0];
      expect(url).toBe(`${USER}/mailFolders/junkemail/messages`);
      expect(params.$filter).toBe("from/emailAddress/address eq 'attacker@evil.com'");
      expect(params).not.toHaveProperty('$orderby');
    });

    it('treats a blank filter and orderby as absent', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      const input = messageActions.listMessages.input.parse({
        mailbox: MAILBOX,
        filter: '   ',
        orderby: ' ',
      });
      await messageActions.listMessages.handler(ctx, input);
      const [, { params }] = mockClient.get.mock.calls[0];
      expect(params).not.toHaveProperty('$filter');
      expect(params.$orderby).toBe('receivedDateTime desc');
    });
  });

  describe('getMessage', () => {
    it('encodes the message id and selects the headers', async () => {
      mockClient.get.mockResolvedValue({ data: { id: MESSAGE_ID } });
      const result = await messageActions.getMessage.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
      });
      expect(result).toEqual({ id: MESSAGE_ID });
      const [url, { params }] = mockClient.get.mock.calls[0];
      expect(url).toBe(`${USER}/messages/${ENCODED_ID}`);
      expect(params.$select).toContain('internetMessageHeaders');
    });

    it('throws the Graph error with its status', async () => {
      mockClient.get.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 404'), {
          isAxiosError: true,
          response: {
            status: 404,
            data: { error: { code: 'ErrorItemNotFound', message: 'Not found.' } },
          },
        })
      );
      await expect(
        messageActions.getMessage.handler(ctx, { mailbox: MAILBOX, messageId: MESSAGE_ID })
      ).rejects.toThrow('Request failed with status code 404: ErrorItemNotFound: Not found.');
    });

    it('throws the 403 of a mailbox outside the application RBAC scope as it is', async () => {
      mockClient.get.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 403'), {
          isAxiosError: true,
          response: {
            status: 403,
            data: { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } },
          },
        })
      );
      await expect(
        messageActions.getMessage.handler(ctx, { mailbox: MAILBOX, messageId: MESSAGE_ID })
      ).rejects.toThrow(
        'Request failed with status code 403: ErrorAccessDenied: Access is denied.'
      );
      expect(mockClient.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('getMessageAsEml', () => {
    it('reads $value as text and returns it as eml', async () => {
      mockClient.get.mockResolvedValue({
        data: 'MIME-Version: 1.0\r\nSubject: Invoice\r\n',
        headers: { 'content-type': 'application/octet-stream' },
      });
      const result = await messageActions.getMessageAsEml.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
      });
      expect(result).toEqual({ eml: 'MIME-Version: 1.0\r\nSubject: Invoice\r\n' });
      expect(mockClient.get).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}/$value`, {
        responseType: 'text',
      });
    });

    it('keeps the Graph error code and message of the text error body', async () => {
      mockClient.get.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 404'), {
          isAxiosError: true,
          response: {
            status: 404,
            data: JSON.stringify({
              error: { code: 'ErrorItemNotFound', message: 'The specified object was not found.' },
            }),
          },
        })
      );
      await expect(
        messageActions.getMessageAsEml.handler(ctx, { mailbox: MAILBOX, messageId: MESSAGE_ID })
      ).rejects.toThrow(
        'Request failed with status code 404: ErrorItemNotFound: The specified object was not found.'
      );
    });

    it('returns large raw content whole and warns agents about its size', async () => {
      const eml = `Subject: Invoice\r\n\r\n${'x'.repeat(2_000_000)}`;
      mockClient.get.mockResolvedValue({ data: eml });
      const result = await messageActions.getMessageAsEml.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
      });
      expect(result.eml).toHaveLength(eml.length);
      expect(messageActions.getMessageAsEml.description).toContain('WARNING');
      expect(messageActions.getAttachment.description).toContain('WARNING');
    });
  });

  describe('attachments', () => {
    it('lists attachment metadata without content', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [{ id: 'a1', size: 10 }] } });
      await messageActions.listAttachments.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
      });
      expect(mockClient.get).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}/attachments`, {
        params: { $select: 'id,name,contentType,size,isInline,lastModifiedDateTime' },
      });
    });

    it('expands the attached item only when expandItem is true', async () => {
      mockClient.get.mockResolvedValue({ data: { id: 'a1', contentBytes: 'SGk=' } });
      const input = { mailbox: MAILBOX, messageId: MESSAGE_ID, attachmentId: 'AAMk/att=' };
      await messageActions.getAttachment.handler(ctx, { ...input, expandItem: false });
      await messageActions.getAttachment.handler(ctx, { ...input, expandItem: true });
      expect(mockClient.get.mock.calls[0]).toEqual([
        `${USER}/messages/${ENCODED_ID}/attachments/AAMk%2Fatt%3D`,
        { params: undefined },
      ]);
      expect(mockClient.get.mock.calls[1][1]).toEqual({
        params: { $expand: 'microsoft.graph.itemattachment/item' },
      });
    });

    it('does not expand the attached item when expandItem is omitted', async () => {
      mockClient.get.mockResolvedValue({ data: { id: 'a1' } });
      const input = messageActions.getAttachment.input.parse({
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
        attachmentId: 'a1',
      });
      await messageActions.getAttachment.handler(ctx, input);
      expect(mockClient.get.mock.calls[0][1]).toEqual({ params: undefined });
    });
  });

  describe('moveMessage and deleteMessage', () => {
    it('moves to the destination and returns the new id without the body', async () => {
      mockClient.post.mockResolvedValue({ data: moved });
      const result = await messageActions.moveMessage.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
        destinationId: 'junkemail',
      });
      expect(mockClient.post).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}/move`, {
        destinationId: 'junkemail',
      });
      expect(result).toEqual({
        id: 'AAMkNEW=',
        subject: 'Invoice',
        from: { emailAddress: { address: 'attacker@evil.com' } },
        receivedDateTime: '2026-12-01T10:00:00Z',
        parentFolderId: 'junk-folder-id',
        internetMessageId: '<abc@evil.com>',
      });
    });

    it('soft-deletes by moving to deleteditems', async () => {
      mockClient.post.mockResolvedValue({ data: moved });
      await messageActions.deleteMessage.handler(ctx, { mailbox: MAILBOX, messageId: MESSAGE_ID });
      expect(mockClient.post).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}/move`, {
        destinationId: 'deleteditems',
      });
    });
  });

  describe('updateMessageStatus', () => {
    it('needs isRead or flagStatus', () => {
      const result = parse('updateMessageStatus', { mailbox: MAILBOX, messageId: MESSAGE_ID });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toBe(
        'updateMessageStatus needs isRead, flagStatus or both'
      );
    });

    it('patches only the given fields and returns id, isRead and flag', async () => {
      mockClient.patch.mockResolvedValue({
        data: { id: MESSAGE_ID, isRead: true, flag: { flagStatus: 'notFlagged' }, subject: 'x' },
      });
      const result = await messageActions.updateMessageStatus.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
        isRead: true,
      });
      expect(mockClient.patch).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}`, {
        isRead: true,
      });
      expect(result).toEqual({ id: MESSAGE_ID, isRead: true, flag: { flagStatus: 'notFlagged' } });

      await messageActions.updateMessageStatus.handler(ctx, {
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
        isRead: false,
        flagStatus: 'flagged',
      });
      expect(mockClient.patch.mock.calls[1][1]).toEqual({
        isRead: false,
        flag: { flagStatus: 'flagged' },
      });
    });
  });

  describe('reportMessage', () => {
    it('sends the PascalCase body keys Graph documents and returns the Graph result', async () => {
      const graphResult = {
        '@odata.context':
          'https://graph.microsoft.com/v1.0/$metadata#microsoft.graph.reportMessageCommandResult',
        properties: [{ key: 'Status', value: 'Success' }],
      };
      mockClient.post.mockResolvedValue({ data: graphResult });
      const input = messageActions.reportMessage.input.parse({
        mailbox: MAILBOX,
        messageId: MESSAGE_ID,
        reportAction: 'phish',
      });
      const result = await messageActions.reportMessage.handler(ctx, input);
      expect(mockClient.post).toHaveBeenCalledWith(`${USER}/messages/${ENCODED_ID}/reportMessage`, {
        ReportAction: 'phish',
        IsMessageMoveRequested: false,
      });
      expect(result).toEqual(graphResult);
      expect(messageActions.reportMessage.output.parse(result)).toEqual(graphResult);
    });

    it('accepts only phish, junk and notJunk', () => {
      const base = { mailbox: MAILBOX, messageId: MESSAGE_ID };
      expect(parse('reportMessage', { ...base, reportAction: 'notJunk' }).success).toBe(true);
      expect(parse('reportMessage', { ...base, reportAction: 'unknown' }).success).toBe(false);
    });
  });
});
