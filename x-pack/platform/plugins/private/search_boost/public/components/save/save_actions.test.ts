/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { QueryClient } from '@kbn/react-query';
import type { BoostProfileInput, BoostRuleInput } from '../../../common/types';
import type { BoostLists } from '../../api';
import { BOOST_QUERY_KEYS } from '../../api';
import { showErrorToast } from '../error_details/show_error_toast';
import { createFetchError } from '../test_utils/create_fetch_error';
import { mockProfiles, mockRules } from '../test_utils/mock_boost_data';
import {
  saveProfileWithToasts,
  saveProjectDefaultWithToasts,
  saveRuleWithToasts,
} from './save_actions';

jest.mock('../error_details/show_error_toast', () => ({ showErrorToast: jest.fn() }));

const showErrorToastMock = jest.mocked(showErrorToast);

const SAVED_TEXT =
  'Changes take effect as resources are provisioned, which can take a while for larger projects.';

const NEW_PROFILE: BoostProfileInput = {
  name: 'catalog-slow',
  type: 'indices',
  min_boost: 1,
  max_boost: 2,
  availability: 'base',
  prewarm: false,
  pinned: false,
};

const NEW_RULE: BoostRuleInput = {
  name: 'catalog-archive',
  index_pattern: 'catalog-archive-*',
  boost_profile: 'archive-cheap',
  priority: 3,
};

const createContext = () => {
  const services = coreMock.createStart();
  const queryClient = new QueryClient();
  queryClient.setQueryData<BoostLists>(BOOST_QUERY_KEYS.lists, {
    profiles: mockProfiles,
    rules: mockRules,
  });
  // Stands in for the lists loading again, which would undo the change made to them here.
  jest.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  return { services, queryClient };
};

const rejectionFromServer = (statusCode: number, body: object) =>
  createFetchError({ response: new Response(null, { status: statusCode }), body });

describe('save actions', () => {
  beforeEach(() => {
    showErrorToastMock.mockClear();
  });

  describe('saveProfileWithToasts', () => {
    it('creates the profile, shows a toast, and loads everything again', async () => {
      const context = createContext();

      expect(await saveProfileWithToasts(context, NEW_PROFILE, { isNew: true })).toEqual({
        status: 'saved',
      });

      expect(context.services.http.post).toHaveBeenCalledWith('/internal/search_boost/profiles', {
        body: JSON.stringify(NEW_PROFILE),
      });
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost profile "catalog-slow"',
        text: SAVED_TEXT,
      });
      expect(context.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: BOOST_QUERY_KEYS.all,
      });
    });

    it('lists the new profile without waiting for the lists to load again', async () => {
      const context = createContext();

      await saveProfileWithToasts(context, NEW_PROFILE, { isNew: true });

      expect(
        context.queryClient.getQueryData<BoostLists>(BOOST_QUERY_KEYS.lists)?.profiles
      ).toContainEqual({ ...NEW_PROFILE, is_builtin: false });
    });

    it('edits the profile under its name, sending only its settings', async () => {
      const context = createContext();
      const { name, ...settings } = { ...NEW_PROFILE, name: 'catalog-fast', max_boost: 4 };

      await saveProfileWithToasts(context, { name, ...settings }, { isNew: false });

      expect(context.services.http.put).toHaveBeenCalledWith(
        '/internal/search_boost/profiles/catalog-fast',
        { body: JSON.stringify(settings) }
      );
      const profiles = context.queryClient.getQueryData<BoostLists>(
        BOOST_QUERY_KEYS.lists
      )?.profiles;
      expect(profiles?.filter((profile) => profile.name === 'catalog-fast')).toEqual([
        { name, ...settings, is_builtin: false },
      ]);
    });

    it('leaves a name in use to the flyout, without a toast', async () => {
      const context = createContext();
      jest
        .mocked(context.services.http.post)
        .mockRejectedValueOnce(
          rejectionFromServer(409, { message: 'taken', attributes: { code: 'name_in_use' } })
        );

      expect(await saveProfileWithToasts(context, NEW_PROFILE, { isNew: true })).toEqual({
        status: 'rejected',
        attributes: { code: 'name_in_use' },
      });
      expect(showErrorToastMock).not.toHaveBeenCalled();
      expect(context.services.notifications.toasts.addSuccess).not.toHaveBeenCalled();
    });

    it.each([
      [true, 'Unable to create boost profile', 'from being created'],
      [false, 'Unable to save boost profile', 'from being saved'],
    ])('reports any other error in a toast when isNew is %p', async (isNew, title, description) => {
      const context = createContext();
      const error = rejectionFromServer(400, {
        message: '[catalog-slow] is builtin and cannot be modified',
      });
      jest.mocked(context.services.http.post).mockRejectedValueOnce(error);
      jest.mocked(context.services.http.put).mockRejectedValueOnce(error);

      expect(await saveProfileWithToasts(context, NEW_PROFILE, { isNew })).toEqual({
        status: 'failed',
      });

      const [[, toast]] = showErrorToastMock.mock.calls;
      expect(toast.title).toBe(title);
      expect(toast.details.description).toContain(description);
      expect(toast.details.failures).toEqual([
        expect.objectContaining({ reason: '[catalog-slow] is builtin and cannot be modified' }),
      ]);
      expect(toast.onRetry).toBeUndefined();
      expect(context.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: BOOST_QUERY_KEYS.lists,
      });
    });
  });

  describe('saveRuleWithToasts', () => {
    it('creates the rule and says it was created', async () => {
      const context = createContext();

      expect(await saveRuleWithToasts(context, NEW_RULE, true)).toEqual({ status: 'saved' });

      expect(context.services.http.post).toHaveBeenCalledWith('/internal/search_boost/rules', {
        body: JSON.stringify(NEW_RULE),
      });
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Created boost rule "catalog-archive"',
        text: SAVED_TEXT,
      });
    });

    it('edits the rule under its name and says it was saved', async () => {
      const context = createContext();
      const { name, ...settings } = { ...NEW_RULE, name: 'logs@custom' };

      await saveRuleWithToasts(context, { name, ...settings }, false);

      expect(context.services.http.put).toHaveBeenCalledWith(
        '/internal/search_boost/rules/logs%40custom',
        { body: JSON.stringify(settings) }
      );
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved boost rule "logs@custom"',
        text: SAVED_TEXT,
      });
    });

    it('leaves a priority tie to the flyout, with the rule it ties with', async () => {
      const context = createContext();
      jest.mocked(context.services.http.post).mockRejectedValueOnce(
        rejectionFromServer(400, {
          message: 'conflicts',
          attributes: { code: 'priority_tie', tiedRuleName: 'catalog' },
        })
      );

      expect(await saveRuleWithToasts(context, NEW_RULE, true)).toEqual({
        status: 'rejected',
        attributes: { code: 'priority_tie', tiedRuleName: 'catalog' },
      });
      expect(showErrorToastMock).not.toHaveBeenCalled();
    });

    it('reports a rule that no longer exists in a toast', async () => {
      const context = createContext();
      jest
        .mocked(context.services.http.put)
        .mockRejectedValueOnce(
          rejectionFromServer(404, { message: 'Boost rule [catalog] not found' })
        );

      await saveRuleWithToasts(context, { ...NEW_RULE, name: 'catalog' }, false);

      const [[, toast]] = showErrorToastMock.mock.calls;
      expect(toast.title).toBe('Unable to save boost rule');
      expect(toast.details.failures).toEqual([
        expect.objectContaining({ status: '404', reason: 'Boost rule [catalog] not found' }),
      ]);
    });
  });

  describe('saveProjectDefaultWithToasts', () => {
    const CHANGE = {
      type: 'data_streams',
      ruleName: 'default_data_streams',
      profileName: 'logs-recent-week',
    } as const;

    it('changes the profile of the default rule without waiting for the lists to load again', async () => {
      const context = createContext();

      expect(await saveProjectDefaultWithToasts(context, CHANGE)).toEqual({ status: 'saved' });

      expect(context.services.http.put).toHaveBeenCalledWith(
        '/internal/search_boost/rules/default_data_streams/boost_profile',
        { body: JSON.stringify({ boost_profile: 'logs-recent-week' }) }
      );
      expect(context.services.notifications.toasts.addSuccess).toHaveBeenCalledWith({
        title: 'Saved the project default for data streams',
        text: SAVED_TEXT,
      });
      const rules = context.queryClient.getQueryData<BoostLists>(BOOST_QUERY_KEYS.lists)?.rules;
      expect(rules?.find(({ name }) => name === 'default_data_streams')).toMatchObject({
        boost_profile: 'logs-recent-week',
      });
    });

    it('reports a failure in a toast', async () => {
      const context = createContext();
      jest
        .mocked(context.services.http.put)
        .mockRejectedValueOnce(rejectionFromServer(500, { message: 'Something broke' }));

      expect(await saveProjectDefaultWithToasts(context, CHANGE)).toEqual({ status: 'failed' });

      const [[, toast]] = showErrorToastMock.mock.calls;
      expect(toast.title).toBe('Unable to save project default');
      expect(toast.details.description).toBe(
        'An error prevented the project default for data streams from being saved.'
      );
    });
  });
});
