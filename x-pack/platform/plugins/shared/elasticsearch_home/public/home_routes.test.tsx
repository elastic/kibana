/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import type { ChromeBreadcrumb } from '@kbn/core/public';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { Router } from '@kbn/shared-ux-router';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { HOME_PATHS } from '../common/constants';
import { HomeRoutes } from './home_routes';
import { renderWithHomeContext } from './test_utils';

jest.mock('./integrated_home_page', () => ({
  IntegratedHomePage: () => <div data-test-subj="integratedHomePage" />,
}));
jest.mock('./hooks/use_elasticsearch_url', () => ({
  useElasticsearchUrl: () => ({ url: undefined, isLoading: false }),
}));

jest.mock('@kbn/file-upload', () => ({
  FileUploadLiteEmbedded: () => <div data-test-subj="fileUploadLiteEmbedded" />,
}));

const setBreadcrumbs = jest.fn((_breadcrumbs: ChromeBreadcrumb[]) => {});

const renderRoutes = (path: string, withBreadcrumbs = true) => {
  const history = createMemoryHistory({ initialEntries: [path] });
  renderWithHomeContext(
    <Router history={history}>
      <HomeRoutes setBreadcrumbs={withBreadcrumbs ? setBreadcrumbs : undefined} />
    </Router>,
    {
      services: {
        chrome: chromeServiceMock.createStartContract(),
        share: sharePluginMock.createStartContract(),
      },
    }
  );
  return history;
};

const lastBreadcrumbs = (): ChromeBreadcrumb[] => setBreadcrumbs.mock.calls.at(-1)?.[0] ?? [];

beforeEach(() => {
  setBreadcrumbs.mockClear();
});

describe('HomeRoutes', () => {
  it('renders the home page at the root', () => {
    renderRoutes(HOME_PATHS.home);

    expect(screen.getByTestId('integratedHomePage')).toBeInTheDocument();
    expect(lastBreadcrumbs()).toEqual([{ text: 'Home' }]);
  });

  it.each([
    [HOME_PATHS.sampleApp, 'elasticsearchHomeSampleAppWizard', 'Clone a sample app'],
    [HOME_PATHS.guidedApi, 'elasticsearchHomeGuidedApiWizard', 'Guided API setup'],
    [HOME_PATHS.uploadFile, 'elasticsearchHomeUploadFileWizard', 'Upload a file'],
  ])('renders the wizard at %s below a Home breadcrumb', (path, testSubj, title) => {
    renderRoutes(path);

    expect(screen.getByTestId(testSubj)).toBeInTheDocument();
    expect(screen.queryByTestId('integratedHomePage')).not.toBeInTheDocument();
    expect(lastBreadcrumbs()).toEqual([{ text: 'Home', href: HOME_PATHS.home }, { text: title }]);
  });

  it('redirects unknown sub-paths to the home page', () => {
    const history = renderRoutes('/does-not-exist');

    expect(history.location.pathname).toBe(HOME_PATHS.home);
    expect(screen.getByTestId('integratedHomePage')).toBeInTheDocument();
  });
});
