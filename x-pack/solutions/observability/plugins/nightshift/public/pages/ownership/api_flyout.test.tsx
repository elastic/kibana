/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { ManageWithApiButton, buildApiExamples } from './api_flyout';

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { http: { basePath: { get: () => '/s/ops' } } } }),
}));

describe('buildApiExamples', () => {
  it('fills in the record id and the Kibana URL, and documents only routes that exist', () => {
    const examples = buildApiExamples({ entity: 'team', id: 'checkout' }, 'https://kb.example');
    const text = examples.map(({ code }) => code).join('\n');

    expect(text).toContain('export KIBANA_URL="https://kb.example"');
    expect(text).toContain('"$KIBANA_URL/internal/ownership/teams/checkout/_accept"');
    expect(text).toContain('"$KIBANA_URL/internal/ownership/teams/checkout/_dismiss"');
    expect(text).toContain('PATCH "$KIBANA_URL/internal/ownership/teams/checkout"');
    expect(text).toContain('POST "$KIBANA_URL/internal/ownership/teams"');
    expect(text).toContain('POST "$KIBANA_URL/internal/ownership/observations"');
    expect(text).toContain('"name": "checkout"');
    expect(text).not.toMatch(/sync|export\?|_merge/);
  });

  it('sends the two internal headers and reads the key from $API_KEY', () => {
    const examples = buildApiExamples({ entity: 'service', id: 'payments-api' }, 'https://kb');
    for (const { key, code } of examples.filter((example) => example.key !== 'url')) {
      expect([key, code]).toEqual([key, expect.stringContaining('ApiKey $API_KEY')]);
      expect(code).toContain('-H "kbn-xsrf: true" -H "x-elastic-internal-origin: kibana"');
    }
    expect(examples.find(({ key }) => key === 'get')?.code).toContain(
      '/internal/ownership/services/payments-api'
    );
  });
});

describe('ManageWithApiButton', () => {
  it('opens the flyout filled in for the record, with copy buttons and a For agents section', () => {
    render(
      <EuiProvider>
        <ManageWithApiButton target={{ entity: 'team', id: 'checkout' }} />
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('nightshiftManageWithApi'));

    const flyout = screen.getByTestId('nightshiftApiFlyout');
    expect(flyout).toHaveTextContent('Manage with the API · checkout');
    expect(screen.getByTestId('nightshiftApiExample-url')).toHaveTextContent(
      `export KIBANA_URL="${window.location.origin}/s/ops"`
    );
    expect(screen.getByTestId('nightshiftApiExample-accept')).toHaveTextContent(
      '/internal/ownership/teams/checkout/_accept'
    );
    expect(screen.getByTestId('nightshiftApiCopy-observation')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftApiForAgents')).toHaveTextContent('ownership.report');
    expect(screen.getByTestId('nightshiftApiForAgents')).toHaveTextContent('cannot accept');
  });
});
