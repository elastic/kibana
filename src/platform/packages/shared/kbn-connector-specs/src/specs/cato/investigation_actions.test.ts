/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Cato } from './cato';
import {
  ACCOUNT_ID,
  gqlError,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

const user = { id: '12', displayName: 'Test User', email: 'test.user@example.com' };
const story = { id: 's-1', summary: 'Suspicious traffic', incident: { criticality: 7 } };

describe('Cato Networks investigation actions', () => {
  resetMocksAroundEachTest();

  describe('lookupUser', () => {
    it('filters by exact email and free text, with the default page', async () => {
      post.mockResolvedValueOnce(
        ok({ user: { userList: { items: [user], pageInfo: { total: 1 } } } })
      );
      await expect(
        run('lookupUser', { email: 'test.user@example.com', searchTerm: 'test' })
      ).resolves.toEqual({ items: [user], total: 1, from: 0, limit: 50 });
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: {
          filter: { email: [{ eq: 'test.user@example.com' }], searchTerm: { search: 'test' } },
          paging: { from: 0, limit: 50 },
        },
      });
    });
  });

  describe('revokeUserSession', () => {
    it('sends the unique ids as numbers', async () => {
      post.mockResolvedValueOnce(ok({ user: { revokeUserSession: { status: 'SUCCESS' } } }));
      await expect(run('revokeUserSession', { userIds: ['12', '7', '12'] })).resolves.toEqual({
        status: 'SUCCESS',
        userIds: ['12', '7'],
      });
      expect(sent(0).query).toContain('$userIds: [Long!]!');
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, userIds: [12, 7] });
    });

    it('fails when Cato cancels the whole request', async () => {
      post.mockResolvedValueOnce(ok({ user: { revokeUserSession: { status: 'FAILURE' } } }));
      await expect(run('revokeUserSession', { userIds: ['12'] })).rejects.toThrow(
        'revokeUserSession: Cato returned FAILURE; no session was revoked (the request is all or nothing)'
      );
    });

    it('fails with the Cato error for an unknown user id', async () => {
      post.mockResolvedValueOnce(
        gqlError('resource_not_found', undefined, { user: { revokeUserSession: null } })
      );
      await expect(run('revokeUserSession', { userIds: ['404'] })).rejects.toThrow(
        /^revokeUserSession: resource_not_found$/
      );
    });

    it('returns SUCCESS again on a repeat call for a user who is already signed out', async () => {
      const reply = ok({ user: { revokeUserSession: { status: 'SUCCESS' } } });
      post.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
      await run('revokeUserSession', { userIds: ['12'] });
      await expect(run('revokeUserSession', { userIds: ['12'] })).resolves.toEqual({
        status: 'SUCCESS',
        userIds: ['12'],
      });
      expect(post).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a non-numeric id', 'abc', { message: 'a Cato user id is numeric' }],
      ['an id of 16 digits', '1'.repeat(16), { code: 'too_big', maximum: 15 }],
    ])('refuses %s', (_title, userId, issue) => {
      const result = Cato.actions.revokeUserSession.input.safeParse({ userIds: [userId] });
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({ ...issue, path: ['userIds', 0] })
      );
    });
  });

  describe('listStories', () => {
    it('sends the time frame with the status and severity filters and the page', async () => {
      post.mockResolvedValueOnce(
        ok({ xdr: { stories: { paging: { total: 6501 }, items: [story] } } })
      );
      await expect(
        run('listStories', {
          timeFrame: 'last.P1D',
          timeFrameModifier: 'StoryUpdate',
          status: ['Open'],
          severity: ['High'],
          limit: 10,
        })
      ).resolves.toEqual({ items: [story], paging: { from: 0, limit: 10, total: 6501 } });
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: {
          filter: [
            {
              timeFrame: { time: 'last.P1D', timeFrameModifier: 'StoryUpdate' },
              status: { in: ['Open'] },
              severity: { in: ['High'] },
            },
          ],
          paging: { from: 0, limit: 10 },
        },
      });
    });
  });

  describe('getStory', () => {
    it('returns the story', async () => {
      post.mockResolvedValueOnce(ok({ xdr: { story } }));
      await expect(run('getStory', { storyId: 's-1' })).resolves.toEqual({ story });
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, storyId: 's-1' });
    });

    it('fails with not found when Cato answers null without an error', async () => {
      post.mockResolvedValueOnce(ok({ xdr: { story: null } }));
      await expect(run('getStory', { storyId: 'missing' })).rejects.toThrow(
        'getStory: story missing not found'
      );
    });

    it('reports a licence or permission error as the Cato error, not as not found', async () => {
      post.mockResolvedValueOnce(gqlError('Access denied', 'Code116', { xdr: null }));
      await expect(run('getStory', { storyId: 's-1' })).rejects.toThrow(
        'getStory: Access denied (Code116)'
      );
    });
  });

  describe('addStoryComment', () => {
    it('adds a USER comment with the author when given', async () => {
      const comment = { id: 'c-1', text: 'Contained', author: 'SOC' };
      post.mockResolvedValueOnce(ok({ xdr: { addStoryComment: { comment } } }));
      await expect(
        run('addStoryComment', { storyId: 's-1', text: 'Contained', author: 'SOC' })
      ).resolves.toEqual({ storyId: 's-1', comment });
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        input: { storyId: 's-1', text: 'Contained', type: 'USER', author: 'SOC' },
      });
    });

    it('fails when Cato answers without the comment', async () => {
      post.mockResolvedValueOnce(ok({ xdr: { addStoryComment: null } }));
      await expect(run('addStoryComment', { storyId: 's-1', text: 'Note' })).rejects.toThrow(
        'addStoryComment: the Cato API returned no comment'
      );
    });
  });

  describe('listEvents', () => {
    it('continues from the marker with the type filters and returns the records', async () => {
      const record = { time: '2026-12-03T10:00:00Z', fieldsMap: { event_type: 'Security' } };
      post.mockResolvedValueOnce(
        ok({ eventsFeed: { marker: 'm-2', fetchedCount: 1, accounts: [{ records: [record] }] } })
      );
      await expect(
        run('listEvents', {
          marker: 'm-1',
          eventType: 'Security',
          eventSubType: 'Internet Firewall',
        })
      ).resolves.toEqual({ marker: 'm-2', fetchedCount: 1, records: [record] });
      expect(sent(0).variables).toEqual({
        accountIds: [ACCOUNT_ID],
        marker: 'm-1',
        filters: [
          { fieldName: 'event_type', operator: 'is', values: ['Security'] },
          { fieldName: 'event_sub_type', operator: 'is', values: ['Internet Firewall'] },
        ],
      });
    });

    it('fails with the account error string, for example when the feed is off', async () => {
      post.mockResolvedValueOnce(
        ok({
          eventsFeed: {
            marker: null,
            fetchedCount: 0,
            accounts: [{ errorString: 'Events feed is disabled', records: null }],
          },
        })
      );
      await expect(run('listEvents', {})).rejects.toThrow('listEvents: Events feed is disabled');
    });
  });

  describe('listSites', () => {
    it('searches by name and flattens the items', async () => {
      post.mockResolvedValueOnce(
        ok({ entityLookup: { total: 2, items: [{ description: 'HQ', entity: { id: '5' } }] } })
      );
      await expect(run('listSites', { search: 'Lon', limit: 1 })).resolves.toEqual({
        items: [{ id: '5', name: null, description: 'HQ' }],
        total: 2,
        from: 0,
        limit: 1,
      });
      expect(sent(0).variables).toEqual({
        accountId: ACCOUNT_ID,
        search: 'Lon',
        from: 0,
        limit: 1,
      });
    });
  });
});
