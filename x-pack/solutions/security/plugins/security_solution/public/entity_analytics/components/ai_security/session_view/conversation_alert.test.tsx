/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useFlyoutApi } from '../../../../flyout_v2/use_flyout_api';
import { useRuleDetailsLink } from '../../../../flyout_v2/rule/main/hooks/use_rule_details_link';
import { ConversationAlert } from './conversation_alert';

jest.mock('../../../../flyout_v2/use_flyout_api');
jest.mock('../../../../flyout_v2/rule/main/hooks/use_rule_details_link');
jest.mock('../../../../flyout_v2/shared/components/cell_actions', () => ({
  cellActionRenderer: jest.fn(),
}));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDate: ({ value }: { value: Date }) => <>{value.toISOString()}</>,
}));

const alert = {
  id: 'first-alert',
  index: '.alerts-000001',
  timestamp: '2026-12-03T12:00:00Z',
  severity: 'high',
  ruleName: 'Shared rule',
  ruleUuid: 'shared-rule',
  ancestry: [],
};

const open = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(useFlyoutApi)
    .mockReturnValue({ openDocumentFlyoutFromIndexAsChild: open } as unknown as ReturnType<
      typeof useFlyoutApi
    >);
  jest.mocked(useRuleDetailsLink).mockReturnValue('/s/example/app/security/rules/id/shared-rule');
});

it('opens the exact record for each occurrence and links separately to their shared rule', () => {
  render(
    <>
      <ConversationAlert alert={alert} primary />
      <ConversationAlert alert={{ ...alert, id: 'second-alert', index: '.alerts-000002' }} />
    </>
  );
  const [first, second] = screen.getAllByRole('button', { name: 'Open alert' });
  fireEvent.click(first);
  fireEvent.click(second);
  expect(open).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ documentId: 'first-alert', indexName: '.alerts-000001' }),
    { useMainHistory: true }
  );
  expect(open).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ documentId: 'second-alert', indexName: '.alerts-000002' }),
    { useMainHistory: true }
  );
  expect(screen.getAllByRole('link', { name: /^View rule/ })[0]).toHaveAttribute(
    'href',
    '/s/example/app/security/rules/id/shared-rule'
  );
  expect(useRuleDetailsLink).toHaveBeenCalledWith({ ruleId: 'shared-rule' });
});

it('retains the rule and creation time when the alert record or related action are unavailable', () => {
  render(<ConversationAlert alert={{ ...alert, index: undefined }} showAssociation />);
  expect(screen.queryByRole('button', { name: 'Open alert' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /^View rule/ })).toBeInTheDocument();
  expect(screen.getByText('Alert record unavailable')).toBeInTheDocument();
  expect(screen.getByText('The related action could not be confirmed')).toBeInTheDocument();
  expect(screen.getByText(/Alert created/)).toHaveTextContent('2026-12-03T12:00:00.000Z');
});
