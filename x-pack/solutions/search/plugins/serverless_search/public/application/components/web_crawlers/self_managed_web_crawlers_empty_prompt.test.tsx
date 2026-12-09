/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { SelfManagedWebCrawlersEmptyPrompt } from './self_managed_web_crawlers_empty_prompt';

jest.mock('../../hooks/use_asset_base_path', () => ({
  useAssetBasePath: () => '/assets',
}));

it('renders the crawler setup instructions and preserves the Serverless link selectors', () => {
  render(
    <I18nProvider>
      <SelfManagedWebCrawlersEmptyPrompt />
    </I18nProvider>
  );

  expect(screen.getByText('Set up a web crawler')).toBeTruthy();
  expect(screen.getByText('Set one or more domain URLs you want to crawl')).toBeTruthy();
  expect(
    screen.getByText('Configure your web crawler and connect it to Elasticsearch')
  ).toBeTruthy();

  const sourceLink = screen.getByRole('link', { name: /^source\b/ });
  expect(sourceLink.getAttribute('href')).toBe('https://github.com/elastic/crawler');
  expect(sourceLink.getAttribute('data-test-subj')).toBe(
    'serverlessSearchEmptyConnectorsPromptSourceLink'
  );

  const dockerLink = screen.getByRole('link', { name: /^Docker\b/ });
  expect(dockerLink.getAttribute('href')).toBe(
    'https://github.com/elastic/crawler?tab=readme-ov-file#running-open-crawler-with-docker'
  );
  expect(dockerLink.getAttribute('data-test-subj')).toBe(
    'serverlessSearchEmptyConnectorsPromptDockerLink'
  );

  const button = screen.getByRole('link', { name: 'Self-managed web crawler' });
  expect(button.getAttribute('data-test-subj')).toBe(
    'serverlessSearchEmptyConnectorsPromptCreateSelfManagedConnectorButton'
  );
});
