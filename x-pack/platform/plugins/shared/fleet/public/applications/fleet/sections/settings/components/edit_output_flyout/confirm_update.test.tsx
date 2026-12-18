/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import type { Output } from '../../../../types';
import { getAgentAndPolicyCountForOutput } from '../../services/agent_and_policies_count';

import { confirmUpdate } from './confirm_update';

jest.mock('../../services/agent_and_policies_count');

const mockedGetCount = getAgentAndPolicyCountForOutput as jest.MockedFunction<
  typeof getAgentAndPolicyCountForOutput
>;

async function renderConfirmDescription(output: Partial<Output>) {
  const confirm = jest.fn().mockResolvedValue(true);
  await confirmUpdate(output as Output, confirm);
  const [, description] = confirm.mock.calls[0];
  return render(<I18nProvider>{description}</I18nProvider>);
}

describe('confirmUpdate', () => {
  beforeEach(() => {
    mockedGetCount.mockResolvedValue({ agentCount: 3, agentPolicyCount: 2 });
  });

  it('warns that fleet server, synthetics and APM are not supported with a Logstash output', async () => {
    await renderConfirmDescription({ name: 'my-logstash', type: 'logstash' });

    expect(
      screen.getByText(
        'Logstash output for agent integration is not supported for fleet server, synthetics and APM.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/with the APM integration cannot use a Logstash output/)).toBeVisible();
  });

  it('does not show the Logstash warning for other output types', async () => {
    await renderConfirmDescription({ name: 'my-es', type: 'elasticsearch' });

    expect(screen.queryByText(/not supported for fleet server/)).not.toBeInTheDocument();
  });
});
