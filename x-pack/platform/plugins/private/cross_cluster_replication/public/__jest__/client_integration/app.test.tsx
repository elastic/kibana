/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import type { ScopedHistory } from '@kbn/core/public';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import './mocks';
import { App } from '../../app/app';

jest.mock('../../app/services/api', () => ({
  ...jest.requireActual('../../app/services/api'),
  loadPermissions: jest
    .fn()
    .mockResolvedValue({ hasPermission: true, missingClusterPrivileges: [] }),
}));

jest.mock('../../app/sections', () => {
  const section = (testSubj: string) => () => <div data-test-subj={testSubj} />;

  return {
    CrossClusterReplicationHome: ({ match }: { match: { params: { section: string } } }) => (
      <div data-test-subj="home">{match.params.section}</div>
    ),
    AutoFollowPatternAdd: section('autoFollowPatternAdd'),
    AutoFollowPatternEdit: section('autoFollowPatternEdit'),
    FollowerIndexAdd: section('followerIndexAdd'),
    FollowerIndexEdit: section('followerIndexEdit'),
  };
});

describe('<App />', () => {
  const setup = (path: string) => {
    const history = createMemoryHistory({ initialEntries: [path] });

    render(
      <IntlProvider locale="en">
        <App history={history as unknown as ScopedHistory} getUrlForApp={() => ''} />
      </IntlProvider>
    );

    return { history };
  };

  test.each(['/', '/foo', '/foo/bar', '/follower_indices/foo', '/auto_follow_patterns/edit'])(
    'redirects %s to the follower indices list',
    async (path) => {
      const { history } = setup(path);

      expect(await screen.findByTestId('home')).toHaveTextContent('follower_indices');
      expect(history.location.pathname).toBe('/follower_indices');
    }
  );

  test.each(['follower_indices', 'auto_follow_patterns'])(
    'renders the %s section of the home page',
    async (section) => {
      const { history } = setup(`/${section}`);

      expect(await screen.findByTestId('home')).toHaveTextContent(section);
      expect(history.location.pathname).toBe(`/${section}`);
    }
  );

  test.each([
    ['/follower_indices/add', 'followerIndexAdd'],
    ['/follower_indices/edit/my-index', 'followerIndexEdit'],
    ['/auto_follow_patterns/add', 'autoFollowPatternAdd'],
    ['/auto_follow_patterns/edit/my-pattern', 'autoFollowPatternEdit'],
  ])('renders %s without redirecting', async (path, testSubj) => {
    const { history } = setup(path);

    expect(await screen.findByTestId(testSubj)).toBeInTheDocument();
    expect(history.location.pathname).toBe(path);
  });
});
