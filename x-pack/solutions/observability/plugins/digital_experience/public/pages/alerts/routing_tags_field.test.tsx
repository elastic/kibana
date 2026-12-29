/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { RoutingTagsField } from './routing_tags_field';

jest.mock('../../hooks/use_kibana_services');

describe('RoutingTagsField', () => {
  const fetch = jest.fn();
  const renderField = () =>
    render(
      <I18nProvider>
        <EuiProvider>
          <RoutingTagsField routingTags={['digital-experience']} onChange={jest.fn()} />
        </EuiProvider>
      </I18nProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKibanaServices).mockReturnValue({
      http: { fetch, get: jest.fn().mockResolvedValue({ items: [] }) },
      share: { url: { locators: { get: () => undefined } } },
      alertingVTwo: { createAlertingV2HostApp: () => ({ actionPolicies: {} }) },
    } as never);
  });

  it('shows which action policies match the routing tags and marks disabled policies', async () => {
    fetch.mockResolvedValue({
      items: [
        { action_policy: { id: 'p-2', name: 'Frontend Slack', enabled: true }, category: 'tags' },
        { action_policy: { id: 'p-3', name: 'PagerDuty', enabled: false }, category: 'tags' },
      ],
      evaluated_count: 2,
      is_truncated: false,
    });
    renderField();
    expect(
      await screen.findByTestId('digitalExperienceAlertRoutingMatchedPolicies')
    ).toHaveTextContent('Matches 2 action policies: Frontend Slack, PagerDuty (disabled)');
    expect(fetch).toHaveBeenCalledWith(
      '/internal/alerting/v2/action_policies/_match',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ rule: { routing_tags: ['digital-experience'] } }),
      })
    );
  });

  it('notes when no tag-matched or catch-all action policy matches the routing tags', async () => {
    fetch.mockResolvedValue({ items: [], evaluated_count: 2, is_truncated: false });
    renderField();
    expect(await screen.findByTestId('digitalExperienceAlertRoutingNoPolicies')).toHaveTextContent(
      'No tag-matched or catch-all action policy matches these tags'
    );
  });
});
