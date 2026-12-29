/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { QueryClient } from '@kbn/react-query';
import type { BoostLists } from '../../api';
import { BOOST_QUERY_KEYS } from '../../api';
import { showErrorToast } from '../error_details/show_error_toast';
import { createFetchError } from '../test_utils/create_fetch_error';
import { mockProfiles, mockRules } from '../test_utils/mock_boost_data';
import { deleteProfileWithToasts, deleteRuleWithToasts } from './delete_actions';

jest.mock('../error_details/show_error_toast', () => ({ showErrorToast: jest.fn() }));

const showErrorToastMock = jest.mocked(showErrorToast);

const createContext = () => {
  const services = coreMock.createStart();
  const queryClient = new QueryClient();
  queryClient.setQueryData<BoostLists>(BOOST_QUERY_KEYS.lists, {
    profiles: mockProfiles,
    rules: mockRules,
  });
  // Stands in for the lists loading again, which would bring the deleted rows back here.
  jest.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  return { services, queryClient };
};

const getListNames = ({ queryClient }: ReturnType<typeof createContext>) => {
  const lists = queryClient.getQueryData<BoostLists>(BOOST_QUERY_KEYS.lists);
  return {
    profiles: lists?.profiles.map(({ name }) => name),
    rules: lists?.rules.map(({ name }) => name),
  };
};

const ALL_NAMES = {
  profiles: mockProfiles.map(({ name }) => name),
  rules: mockRules.map(({ name }) => name),
};

const CATALOG_FAST_RULE_NAMES = mockRules
  .filter(({ boost_profile: profile }) => profile === 'catalog-fast')
  .map(({ name }) => name);

const getToastInput = () => showErrorToastMock.mock.calls[0][1];

describe('delete actions', () => {
  beforeEach(() => {
    showErrorToastMock.mockClear();
  });

  describe('deleteRuleWithToasts', () => {
    it('deletes the rule, shows a toast, and loads the lists and simulations again', async () => {
      const context = createContext();

      await deleteRuleWithToasts(context, 'catalog');

      expect(context.services.http.delete).toHaveBeenCalledWith(
        '/internal/search_boost/rules/catalog'
      );
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost rule "catalog"'
      );
      expect(context.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: BOOST_QUERY_KEYS.lists,
      });
      expect(context.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: BOOST_QUERY_KEYS.simulations,
      });
    });

    it('takes the rule off the lists without waiting for them to load again', async () => {
      const context = createContext();

      await deleteRuleWithToasts(context, 'catalog');

      expect(getListNames(context)).toEqual({
        profiles: ALL_NAMES.profiles,
        rules: ALL_NAMES.rules.filter((name) => name !== 'catalog'),
      });
    });

    it("doesn't report a deleted rule as failed when what follows fails", async () => {
      const context = createContext();
      const onDone = jest.fn(() => {
        throw new Error('Out of navigation scope');
      });

      await expect(deleteRuleWithToasts({ ...context, onDone }, 'catalog')).rejects.toThrow(
        'Out of navigation scope'
      );

      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost rule "catalog"'
      );
      expect(showErrorToastMock).not.toHaveBeenCalled();
      expect(context.queryClient.invalidateQueries).toHaveBeenCalled();
    });

    it('encodes the name in the path', async () => {
      const context = createContext();

      await deleteRuleWithToasts(context, 'logs/#1');

      expect(context.services.http.delete).toHaveBeenCalledWith(
        '/internal/search_boost/rules/logs%2F%231'
      );
    });

    it('shows an error toast that can try again', async () => {
      const context = createContext();
      context.services.http.delete.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 403, statusText: 'Forbidden' }),
          body: { message: 'action [cluster:admin/boost/rule/delete] is unauthorized' },
        })
      );

      const onDone = jest.fn();

      await deleteRuleWithToasts({ ...context, onDone }, 'catalog');

      expect(context.services.notifications.toasts.addSuccess).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();
      expect(getListNames(context)).toEqual(ALL_NAMES);
      expect(getToastInput()).toEqual({
        title: 'Unable to delete boost rule',
        details: {
          description:
            'An error prevented the boost rule "catalog" from being deleted. You can try again.',
          failures: [
            {
              name: undefined,
              status: '403 Forbidden',
              reason: 'action [cluster:admin/boost/rule/delete] is unauthorized',
            },
          ],
        },
        onRetry: expect.any(Function),
      });
      expect(context.queryClient.invalidateQueries).toHaveBeenCalled();

      await getToastInput().onRetry?.();

      expect(context.services.http.delete).toHaveBeenCalledTimes(2);
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost rule "catalog"'
      );
      expect(onDone).toHaveBeenCalledTimes(1);
    });
  });

  describe('deleteProfileWithToasts', () => {
    it('deletes the profile and shows a toast', async () => {
      const context = createContext();

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(context.services.http.delete).toHaveBeenCalledWith(
        '/internal/search_boost/profiles/catalog-fast',
        { body: JSON.stringify({ ruleNames: ['catalog'] }) }
      );
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost profile "catalog-fast"'
      );
      expect(context.queryClient.invalidateQueries).toHaveBeenCalled();
    });

    it('takes the profile and its rules off the lists without waiting for them to load again', async () => {
      const context = createContext();

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(CATALOG_FAST_RULE_NAMES.length).toBeGreaterThan(0);
      expect(getListNames(context)).toEqual({
        profiles: ALL_NAMES.profiles.filter((name) => name !== 'catalog-fast'),
        rules: ALL_NAMES.rules.filter((name) => !CATALOG_FAST_RULE_NAMES.includes(name)),
      });
    });

    it("doesn't report a deleted profile as failed when what follows fails", async () => {
      const context = createContext();
      const onDone = jest.fn(() => {
        throw new Error('Out of navigation scope');
      });

      await expect(
        deleteProfileWithToasts({ ...context, onDone }, 'catalog-fast', ['catalog'])
      ).rejects.toThrow('Out of navigation scope');

      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        'Deleted boost profile "catalog-fast"'
      );
      expect(showErrorToastMock).not.toHaveBeenCalled();
    });

    it('lists the rules that failed to delete, which kept the profile', async () => {
      const context = createContext();
      const failures = [
        { name: 'catalog', status: '409 Conflict', reason: 'rule is being updated' },
        { name: 'catalog-eu', reason: 'socket hang up' },
      ];
      context.services.http.delete.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 500, statusText: 'Internal Server Error' }),
          body: {
            message: 'Unable to delete boost rules',
            attributes: { ruleCount: 3, failures },
          },
        })
      );

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(getToastInput()).toEqual({
        title: 'Unable to delete boost profile',
        text: 'Couldn\'t delete 2 of the 3 rules that use "catalog-fast", so the profile was kept.',
        details: {
          description:
            'Couldn\'t delete 2 of the 3 rules that use "catalog-fast", so the profile was kept. You can try again.',
          nameColumn: 'Boost rule',
          failures,
        },
        onRetry: expect.any(Function),
      });
      expect(getListNames(context)).toEqual(ALL_NAMES);
      expect(context.queryClient.invalidateQueries).toHaveBeenCalled();
    });

    it('says the only rule that uses the profile failed to delete', async () => {
      const context = createContext();
      const failures = [{ name: 'catalog', status: '403 Forbidden', reason: 'unauthorized' }];
      context.services.http.delete.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 403, statusText: 'Forbidden' }),
          body: { message: 'Unable to delete boost rules', attributes: { ruleCount: 1, failures } },
        })
      );

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(getToastInput()).toEqual(
        expect.objectContaining({
          text: 'Couldn\'t delete the rule that uses "catalog-fast", so the profile was kept.',
          details: expect.objectContaining({
            description:
              'Couldn\'t delete the rule that uses "catalog-fast", so the profile was kept. You can try again.',
          }),
        })
      );
    });

    it.each([
      [
        1,
        'Deleted the rule that used "catalog-fast", but not the profile.',
        'Deleted the rule that used "catalog-fast", but an error prevented the profile from being deleted. You can try again.',
      ],
      [
        2,
        'Deleted the 2 rules that used "catalog-fast", but not the profile.',
        'Deleted the 2 rules that used "catalog-fast", but an error prevented the profile from being deleted. You can try again.',
      ],
    ])(
      'says the rules are gone when only the profile fails to delete (%s)',
      async (ruleCount, text, description) => {
        const context = createContext();
        context.services.http.delete.mockRejectedValueOnce(
          createFetchError({
            response: new Response(null, { status: 409, statusText: 'Conflict' }),
            body: { message: 'profile is being updated', attributes: { ruleCount, failures: [] } },
          })
        );

        await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

        expect(getToastInput()).toEqual({
          title: 'Unable to delete boost profile',
          text,
          details: {
            description,
            failures: [
              { name: undefined, status: '409 Conflict', reason: 'profile is being updated' },
            ],
          },
          onRetry: expect.any(Function),
        });
      }
    );

    it('lists the rules that started using the profile, without "Try again"', async () => {
      const context = createContext();
      context.services.http.delete.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 409, statusText: 'Conflict' }),
          body: {
            message: 'Boost rules started using [catalog-fast] after the deletion was confirmed',
            attributes: { ruleCount: 2, failures: [], unconfirmedRuleNames: ['catalog-eu'] },
          },
        })
      );

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(getToastInput()).toEqual({
        title: 'Unable to delete boost profile',
        text: 'A boost rule started using "catalog-fast" after you confirmed, so nothing was deleted.',
        details: {
          description:
            'A boost rule started using "catalog-fast" after you confirmed, so nothing was deleted. Delete the profile again to review the rules that use it.',
          nameColumn: 'Boost rule',
          failures: [
            {
              name: 'catalog-eu',
              reason: 'Started using the profile after the deletion was confirmed.',
            },
          ],
        },
        onRetry: undefined,
      });
    });

    it('describes the request when the profile itself fails to delete', async () => {
      const context = createContext();
      context.services.http.delete.mockRejectedValueOnce(
        createFetchError({
          response: new Response(null, { status: 400, statusText: 'Bad Request' }),
          body: { message: 'Boost profile [catalog-fast] is Elastic-managed' },
        })
      );

      await deleteProfileWithToasts(context, 'catalog-fast', ['catalog']);

      expect(getToastInput().text).toBeUndefined();
      expect(getToastInput().details).toEqual({
        description:
          'An error prevented the boost profile "catalog-fast" from being deleted. You can try again.',
        failures: [
          {
            name: undefined,
            status: '400 Bad Request',
            reason: 'Boost profile [catalog-fast] is Elastic-managed',
          },
        ],
      });

      await getToastInput().onRetry?.();

      expect(context.services.http.delete).toHaveBeenCalledTimes(2);
    });
  });
});
