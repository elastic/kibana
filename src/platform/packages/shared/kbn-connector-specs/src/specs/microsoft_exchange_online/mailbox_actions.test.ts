/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { mailboxActions } from './mailbox_actions';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const USER = `${GRAPH_BASE}/users/analyst%40contoso.com`;
const MAILBOX = 'analyst@contoso.com';
const RULE_ID = 'AQAAAJ5dZqA=';

describe('mailbox actions', () => {
  const mockClient = { get: jest.fn(), post: jest.fn(), patch: jest.fn() };
  const ctx = { client: mockClient, log: { debug: jest.fn() } } as unknown as ActionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('listFolders', () => {
    it('sends includeHiddenFolders only when includeHidden is true', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [{ id: 'f1', displayName: 'Inbox' }] } });
      const result = await mailboxActions.listFolders.handler(
        ctx,
        mailboxActions.listFolders.input.parse({ mailbox: MAILBOX })
      );
      expect(result).toEqual({ value: [{ id: 'f1', displayName: 'Inbox' }] });
      await mailboxActions.listFolders.handler(ctx, {
        mailbox: MAILBOX,
        includeHidden: true,
        top: 50,
      });
      const [url, first] = mockClient.get.mock.calls[0];
      expect(url).toBe(`${USER}/mailFolders`);
      expect(first.params).toEqual(
        expect.objectContaining({ $top: 10, includeHiddenFolders: undefined })
      );
      expect(mockClient.get.mock.calls[1][1].params).toEqual(
        expect.objectContaining({ $top: 50, includeHiddenFolders: 'true' })
      );
    });
  });

  describe('next pages', () => {
    const link = (path: string, cursor = '$skiptoken=abc') => `${GRAPH_BASE}${path}?${cursor}`;

    it.each([
      ['listMailboxes', {}, `${GRAPH_BASE}/users`],
      ['listFolders', { mailbox: MAILBOX }, `${USER}/mailFolders`],
      ['listMailboxRules', { mailbox: MAILBOX }, `${USER}/mailFolders/inbox/messageRules`],
    ] as const)('%s asks its own collection for the next page', async (name, input, url) => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      const action = mailboxActions[name];
      const parsed = action.input.parse({ ...input, nextLink: link('/users/other/x') });
      await action.handler(ctx, parsed as never);
      expect(mockClient.get.mock.calls[0][0]).toBe(url);
      expect(mockClient.get.mock.calls[0][1].params).toEqual(
        expect.objectContaining({ $skiptoken: 'abc' })
      );
    });

    it('listMailboxes keeps its own filter, projection and ConsistencyLevel header', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      await mailboxActions.listMailboxes.handler(ctx, {
        top: 100,
        nextLink: link('/users', '$skiptoken=abc&$select=id,passwordProfile'),
      });
      const [, options] = mockClient.get.mock.calls[0];
      expect(options.headers).toEqual({ ConsistencyLevel: 'eventual' });
      expect(options.params).toEqual(
        expect.objectContaining({
          $select: 'id,displayName,mail,userPrincipalName,accountEnabled',
          $skiptoken: 'abc',
        })
      );
    });

    it('refuses a nextLink that is not a Graph v1.0 link with a paging position', async () => {
      for (const nextLink of [
        'https://evil.example/v1.0/users/u1/mailFolders?$skip=1',
        `${USER}/mailFolders?$select=id`,
      ]) {
        await expect(
          mailboxActions.listFolders.handler(ctx, {
            mailbox: MAILBOX,
            top: 10,
            includeHidden: false,
            nextLink,
          })
        ).rejects.toThrow('nextLink must be');
      }
      expect(mockClient.get).not.toHaveBeenCalled();
    });
  });

  describe('createFolder', () => {
    it('posts the display name and returns the new folder', async () => {
      mockClient.post.mockResolvedValue({ data: { id: 'new-folder', displayName: 'Quarantine' } });
      const result = await mailboxActions.createFolder.handler(ctx, {
        mailbox: MAILBOX,
        displayName: 'Quarantine',
      });
      expect(mockClient.post).toHaveBeenCalledWith(`${USER}/mailFolders`, {
        displayName: 'Quarantine',
      });
      expect(result).toEqual({ id: 'new-folder', displayName: 'Quarantine' });
    });

    it('throws the Graph error when the folder already exists', async () => {
      mockClient.post.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 409'), {
          isAxiosError: true,
          response: {
            status: 409,
            data: {
              error: {
                code: 'ErrorFolderExists',
                message: 'A folder with the specified name already exists.',
              },
            },
          },
        })
      );
      await expect(
        mailboxActions.createFolder.handler(ctx, { mailbox: MAILBOX, displayName: 'Quarantine' })
      ).rejects.toThrow(
        'Request failed with status code 409: ErrorFolderExists: A folder with the specified name already exists.'
      );
    });
  });

  describe('sendMessage', () => {
    it('sends the message envelope, saves it to Sent Items and returns accepted', async () => {
      mockClient.post.mockResolvedValue({ status: 202, data: '' });
      const input = mailboxActions.sendMessage.input.parse({
        mailbox: MAILBOX,
        to: ['user@contoso.com', 'soc@contoso.com'],
        subject: 'Phishing removed',
        body: 'We removed a phishing email from your mailbox.',
      });
      const result = await mailboxActions.sendMessage.handler(ctx, input);
      expect(result).toEqual({ accepted: true });
      expect(mockClient.post).toHaveBeenCalledWith(`${USER}/sendMail`, {
        message: {
          subject: 'Phishing removed',
          body: { contentType: 'text', content: 'We removed a phishing email from your mailbox.' },
          toRecipients: [
            { emailAddress: { address: 'user@contoso.com' } },
            { emailAddress: { address: 'soc@contoso.com' } },
          ],
        },
        saveToSentItems: true,
      });
    });

    it('takes 1 to 50 valid recipients', () => {
      const base = { mailbox: MAILBOX, subject: 's', body: 'b' };
      const parse = (to: string[]) => mailboxActions.sendMessage.input.safeParse({ ...base, to });
      expect(parse([]).success).toBe(false);
      expect(parse(['not-an-address']).success).toBe(false);
      expect(parse(Array.from({ length: 50 }, (_, i) => `u${i}@contoso.com`)).success).toBe(true);
      expect(parse(Array.from({ length: 51 }, (_, i) => `u${i}@contoso.com`)).success).toBe(false);
    });

    it('takes a subject of up to 998 characters', () => {
      const base = { mailbox: MAILBOX, to: ['user@contoso.com'], body: 'b' };
      const { input } = mailboxActions.sendMessage;
      expect(input.safeParse({ ...base, subject: 'x'.repeat(998) }).success).toBe(true);
      expect(input.safeParse({ ...base, subject: 'x'.repeat(999) }).success).toBe(false);
    });
  });

  describe('listMailboxes', () => {
    it('lists users with an address as an advanced query', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [], '@odata.count': 0 } });
      await mailboxActions.listMailboxes.handler(ctx, mailboxActions.listMailboxes.input.parse({}));
      expect(mockClient.get).toHaveBeenCalledWith(`${GRAPH_BASE}/users`, {
        headers: { ConsistencyLevel: 'eventual' },
        params: {
          $filter: 'mail ne null',
          $count: true,
          $top: 100,
          $select: 'id,displayName,mail,userPrincipalName,accountEnabled',
        },
      });
    });

    it('combines an extra filter with mail ne null', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      await mailboxActions.listMailboxes.handler(ctx, {
        filter: "endsWith(mail,'@contoso.com')",
        top: 999,
      });
      expect(mockClient.get.mock.calls[0][1].params.$filter).toBe(
        "mail ne null and (endsWith(mail,'@contoso.com'))"
      );
      expect(mailboxActions.listMailboxes.input.safeParse({ top: 1000 }).success).toBe(false);
    });

    it('treats a blank filter as absent', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [] } });
      await mailboxActions.listMailboxes.handler(
        ctx,
        mailboxActions.listMailboxes.input.parse({ filter: '  ' })
      );
      expect(mockClient.get.mock.calls[0][1].params.$filter).toBe('mail ne null');
    });
  });

  describe('inbox rules', () => {
    it('lists and gets inbox rules', async () => {
      mockClient.get.mockResolvedValue({ data: { value: [{ id: RULE_ID }] } });
      await mailboxActions.listMailboxRules.handler(ctx, { mailbox: MAILBOX });
      await mailboxActions.getMailboxRule.handler(ctx, { mailbox: MAILBOX, ruleId: RULE_ID });
      expect(mockClient.get.mock.calls[0][0]).toBe(`${USER}/mailFolders/inbox/messageRules`);
      expect(mockClient.get.mock.calls[1][0]).toBe(
        `${USER}/mailFolders/inbox/messageRules/AQAAAJ5dZqA%3D`
      );
    });

    it('disables a rule and returns id, displayName and isEnabled', async () => {
      mockClient.patch.mockResolvedValue({
        data: { id: RULE_ID, displayName: 'Forward all', isEnabled: false, sequence: 1 },
      });
      const result = await mailboxActions.disableMailboxRule.handler(ctx, {
        mailbox: MAILBOX,
        ruleId: RULE_ID,
      });
      expect(mockClient.patch).toHaveBeenCalledWith(
        `${USER}/mailFolders/inbox/messageRules/AQAAAJ5dZqA%3D`,
        { isEnabled: false }
      );
      expect(result).toEqual({ id: RULE_ID, displayName: 'Forward all', isEnabled: false });
    });

    it('rejects a blank or dot-segment rule id', () => {
      const { input } = mailboxActions.disableMailboxRule;
      expect(input.safeParse({ mailbox: MAILBOX, ruleId: ' ' }).success).toBe(false);
      expect(input.safeParse({ mailbox: MAILBOX, ruleId: '.' }).success).toBe(false);
    });
  });
});
