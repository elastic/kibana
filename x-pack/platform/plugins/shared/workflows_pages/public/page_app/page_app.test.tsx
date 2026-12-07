/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import type { PageUi } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import type { WorkflowPageDefinition } from '../../common';
import { PageApp, PHISHING_NOTICE_AUTHOR, PHISHING_NOTICE_WARNING } from './page_app';

const page = { workflowId: 'wf-1', pageId: 'default', secret: 'the-secret' };
const apiPath = '/internal/workflows/pages/wf-1/default/k/the-secret';

const definition: WorkflowPageDefinition = {
  title: 'Report a bug',
  description: 'Tell us what broke',
  inputs: {
    type: 'object',
    properties: {
      summary: { type: 'string', title: 'Summary', minLength: 3 },
      kind: { type: 'string', title: 'Kind', enum: ['ui', 'api'] },
    },
    required: ['summary'],
    allOf: [
      {
        if: { properties: { kind: { const: 'api' } }, required: ['kind'] },
        then: {
          properties: { endpoint: { type: 'string', title: 'Endpoint' } },
          required: ['endpoint'],
        },
      },
    ],
  },
  ui: { kind: { 'ui:widget': 'radio' } },
};

const XSS_PAYLOADS = [
  '<script>window.__pwned = true</script>',
  '<img src=x onerror="window.__pwned = true">',
  // Built at runtime: the lint rule rejects a `javascript:` literal, even as test input.
  `${['java', 'script'].join('')}:window.__pwned=true`,
];

const setup = (pageDefinition: WorkflowPageDefinition = definition) => {
  const http = httpServiceMock.createSetupContract();
  http.get.mockResolvedValue(pageDefinition);
  http.post.mockResolvedValue({ submitted: true });
  render(
    <I18nProvider>
      <PageApp http={http} page={page} />
    </I18nProvider>
  );
  return http;
};

describe('PageApp', () => {
  it('fetches the definition and renders the title, description, and notice', async () => {
    const http = setup();

    expect(await screen.findByRole('heading', { name: 'Report a bug' })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(apiPath);
    expect(screen.getByText('Tell us what broke')).toBeInTheDocument();
    const notice = screen.getByTestId('workflowPageNotice');
    expect(notice).toHaveTextContent(PHISHING_NOTICE_AUTHOR);
    expect(notice).toHaveTextContent(PHISHING_NOTICE_WARNING);
  });

  it('shows the not found prompt when the definition does not load', async () => {
    const http = httpServiceMock.createSetupContract();
    http.get.mockRejectedValue(new Error('Not Found'));
    render(
      <I18nProvider>
        <PageApp http={http} page={page} />
      </I18nProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Page not available' })).toBeInTheDocument();
  });

  it('shows a conditional field only while its rule applies', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    expect(screen.queryByLabelText('Endpoint')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('api'));
    expect(await screen.findByLabelText('Endpoint')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('ui'));
    await waitFor(() => expect(screen.queryByLabelText('Endpoint')).not.toBeInTheDocument());
  });

  it('shows field errors from the shared validator and posts nothing', async () => {
    const http = setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.click(screen.getByTestId('workflowPageSubmit'));

    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('posts the values as JSON and shows the confirmation', async () => {
    const http = setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.type(screen.getByLabelText(/Summary/), 'Login fails');
    await userEvent.click(screen.getByTestId('workflowPageSubmit'));

    expect(await screen.findByTestId('workflowPageSubmitted')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith(apiPath, {
      body: JSON.stringify({ summary: 'Login fails' }),
    });
  });

  it('shows the field errors of a 400 from the server inline', async () => {
    const http = setup();
    http.post.mockRejectedValue({
      body: {
        message: 'Some fields are not valid.',
        attributes: { issues: [{ path: ['summary'], message: 'Summary is taken' }] },
      },
    });
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.type(screen.getByLabelText(/Summary/), 'Login fails');
    fireEvent.submit(screen.getByTestId('workflowPageSubmit').closest('form') as HTMLFormElement);

    expect(await screen.findByText('Summary is taken')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowPageSubmitted')).not.toBeInTheDocument();
  });

  it.each(XSS_PAYLOADS)('renders author text as plain text: %s', async (payload) => {
    setup({
      title: payload,
      description: payload,
      inputs: {
        type: 'object',
        properties: {
          note: { type: 'string', title: payload, description: payload, default: payload },
          choice: { type: 'string', title: 'Choice', enum: [payload] },
        },
      },
      ui: {
        note: { 'ui:help': payload, 'ui:placeholder': payload },
        choice: { 'ui:widget': 'radio' },
        'ui:submitButtonOptions': { submitText: payload },
      } as PageUi,
    });

    expect(await screen.findByRole('heading', { name: payload })).toBeInTheDocument();
    expect(screen.getAllByText(payload, { exact: false }).length).toBeGreaterThan(1);
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
  });
});
