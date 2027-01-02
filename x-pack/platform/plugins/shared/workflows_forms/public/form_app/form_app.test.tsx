/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import moment from 'moment';
import React from 'react';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { I18nProvider } from '@kbn/i18n-react';
import type { FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import type { WorkflowFormDefinition } from '@kbn/workflows/common/forms';
import type { WorkflowFormTarget } from '../../common';
import { FormApp, PHISHING_NOTICE_AUTHOR, PHISHING_NOTICE_WARNING } from './form_app';

const formTarget: WorkflowFormTarget = { kind: 'form', formLinkId: 'the-form-link-id' };
const apiPath = '/internal/workflows/forms/the-form-link-id';

const definition: WorkflowFormDefinition = {
  title: 'Report a bug',
  description: 'Tell us what broke',
  inputs: {
    type: 'object',
    properties: {
      summary: { type: 'string', title: 'Summary', minLength: 3 },
      kind: { type: 'string', title: 'Kind', enum: ['ui', 'api'] },
    },
    required: ['summary'],
  },
  ui: { kind: { 'ui:widget': 'radio' } },
};

const XSS_PAYLOADS = [
  '<script>window.__pwned = true</script>',
  '<img src=x onerror="window.__pwned = true">',
  // Built at runtime: the lint rule rejects a `javascript:` literal, even as test input.
  `${['java', 'script'].join('')}:window.__pwned=true`,
];

const docTitle = { change: jest.fn(), reset: jest.fn() };

const setup = (formDefinition: WorkflowFormDefinition = definition) => {
  const http = httpServiceMock.createSetupContract();
  http.get.mockResolvedValue(formDefinition);
  http.post.mockResolvedValue({ submitted: true });
  render(
    <I18nProvider>
      <FormApp http={http} docTitle={docTitle} target={formTarget} />
    </I18nProvider>
  );
  return http;
};

describe('FormApp', () => {
  beforeEach(() => jest.clearAllMocks());

  it('fetches the definition and renders the title, description, and notice', async () => {
    const http = setup();

    expect(await screen.findByRole('heading', { name: 'Report a bug' })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(apiPath, {});
    expect(screen.getByText('Tell us what broke')).toBeInTheDocument();
    const notice = screen.getByTestId('workflowFormNotice');
    expect(notice).toHaveTextContent(PHISHING_NOTICE_AUTHOR);
    expect(notice).toHaveTextContent(PHISHING_NOTICE_WARNING);
  });

  it('keeps the line breaks of a multi-line description', async () => {
    setup({ ...definition, description: '1. Check the order\n2. Approve the refund' });

    const description = await screen.findByTestId('workflowFormDescription');
    const paragraph = description.querySelector('p');
    expect(paragraph?.textContent).toBe('1. Check the order\n2. Approve the refund');
    expect(paragraph).toHaveStyle({ whiteSpace: 'pre-wrap' });
  });

  it('shows the form title in the browser tab, and keeps it after the submit', async () => {
    setup();
    expect(docTitle.reset).toHaveBeenCalled();
    expect(docTitle.change).not.toHaveBeenCalled();

    await screen.findByRole('heading', { name: 'Report a bug' });
    expect(docTitle.change).toHaveBeenLastCalledWith('Report a bug');

    docTitle.reset.mockClear();
    await userEvent.type(screen.getByLabelText(/Summary/), 'Broken');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));
    await screen.findByTestId('workflowFormSubmitted');
    expect(docTitle.reset).not.toHaveBeenCalled();
    expect(docTitle.change).toHaveBeenLastCalledWith('Report a bug');
  });

  it('shows the not found prompt when the definition API returns 404', async () => {
    const http = httpServiceMock.createSetupContract();
    http.get.mockRejectedValue({ response: { status: 404 } });
    render(
      <I18nProvider>
        <FormApp http={http} docTitle={docTitle} target={formTarget} />
      </I18nProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Form not available' })).toBeInTheDocument();
    expect(docTitle.reset).toHaveBeenCalled();
    expect(docTitle.change).not.toHaveBeenCalled();
  });

  it('offers a retry, not "not found", when the definition hits a limit', async () => {
    const http = httpServiceMock.createSetupContract();
    http.get.mockRejectedValueOnce({ response: { status: 429 } }).mockResolvedValue(definition);
    render(
      <I18nProvider>
        <FormApp http={http} docTitle={docTitle} target={formTarget} />
      </I18nProvider>
    );

    expect(
      await screen.findByRole('heading', { name: 'The form could not load' })
    ).toBeInTheDocument();
    expect(docTitle.change).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Report a bug' })).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(docTitle.change).toHaveBeenLastCalledWith('Report a bug');
  });

  it('renders a field that uses a Kibana built-in definition', async () => {
    setup({
      title: 'Notify',
      inputs: {
        type: 'object',
        properties: {
          group: { title: 'Group', $ref: '#/kibana/definitions/alertingV2NotificationGroup' },
        },
      },
    } as WorkflowFormDefinition);

    expect(await screen.findByTestId('workflowFormSubmit')).toBeInTheDocument();
    expect(screen.queryByText(/could not find|unable to/i)).toBeNull();
  });

  it('shows field errors from the shared validator and posts nothing', async () => {
    const http = setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('posts the values as JSON and shows the confirmation', async () => {
    const http = setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.type(screen.getByLabelText(/Summary/), 'Login fails');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByTestId('workflowFormSubmitted')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith(apiPath, {
      body: JSON.stringify({ summary: 'Login fails' }),
    });
  });

  it('shows a busy submit button while the submit is pending', async () => {
    const http = setup();
    http.post.mockReturnValue(new Promise(() => {}));
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.type(screen.getByLabelText(/Summary/), 'Login fails');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() => expect(screen.getByTestId('workflowFormSubmit')).toBeDisabled());
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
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
    fireEvent.submit(screen.getByTestId('workflowFormSubmit').closest('form') as HTMLFormElement);

    expect(await screen.findByText('Summary is taken')).toBeInTheDocument();
    expect(screen.queryByTestId('workflowFormSubmitted')).not.toBeInTheDocument();
  });

  it('shows a string over the size limit under its field and posts nothing', async () => {
    const http = setup();
    await screen.findByRole('heading', { name: 'Report a bug' });

    fireEvent.change(screen.getByLabelText(/Summary/), { target: { value: 'x'.repeat(10_001) } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(
      await screen.findByText('This value is too long. The limit is 10,000 characters.')
    ).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('says that the answers are too long when the body is over the limit, and posts nothing', async () => {
    const http = setup({
      title: 'Report a bug',
      inputs: {
        type: 'object',
        properties: { logs: { type: 'string', title: 'Logs', maxLength: 100_000 } },
      },
    });
    await screen.findByRole('heading', { name: 'Report a bug' });

    // 30,000 characters of 3 bytes each: under the field limit, over 64 KB.
    fireEvent.change(screen.getByLabelText(/Logs/), { target: { value: '\u20ac'.repeat(30_000) } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(
      await screen.findByText('Your answers are too long in total. Shorten them and try again.')
    ).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('says that the answers are too long when the server returns 413', async () => {
    const http = setup();
    http.post.mockRejectedValue({ response: { status: 413 } });
    await screen.findByRole('heading', { name: 'Report a bug' });

    await userEvent.type(screen.getByLabelText(/Summary/), 'Login fails');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(
      await screen.findByText('Your answers are too long in total. Shorten them and try again.')
    ).toBeInTheDocument();
  });

  it('shows the errors of an object itself, not only of its fields', async () => {
    const http = setup({
      title: 'Reach us',
      inputs: {
        type: 'object',
        properties: {
          contact: {
            type: 'object',
            title: 'Contact',
            properties: { email: { type: 'string', title: 'Email' } },
          },
        },
      },
    });
    http.post.mockRejectedValue({
      body: {
        message: 'Some fields are not valid.',
        attributes: {
          issues: [
            { path: [], message: 'Pick one option' },
            { path: ['contact'], message: 'Give an email or a phone' },
          ],
        },
      },
    });
    await screen.findByRole('heading', { name: 'Reach us' });

    fireEvent.submit(screen.getByTestId('workflowFormSubmit').closest('form') as HTMLFormElement);

    expect(await screen.findByText('Pick one option')).toBeInTheDocument();
    expect(screen.getByText('Give an email or a phone')).toBeInTheDocument();
  });

  it('sends date, date-time, time, and URL fields in their JSON Schema formats', async () => {
    const http = setup({
      title: 'Book a slot',
      inputs: {
        type: 'object',
        title: 'Root schema title',
        properties: {
          day: { type: 'string', format: 'date', title: 'Day' },
          slot: { type: 'string', format: 'date-time', title: 'Slot' },
          start: { type: 'string', format: 'time', title: 'Start' },
          site: { type: 'string', format: 'uri', title: 'Site' },
        },
      },
    });

    const day = await screen.findByLabelText('Day');
    // The form draws the heading. RJSF does not draw the root schema title.
    expect(screen.queryByText('Root schema title')).toBeNull();
    expect(screen.getByLabelText('Site')).toHaveAttribute('type', 'url');

    fireEvent.change(day, { target: { value: '12/08/2026' } });
    fireEvent.change(screen.getByLabelText('Slot'), { target: { value: '12/08/2026 10:30' } });
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '10:30' } });
    await userEvent.type(screen.getByLabelText('Site'), 'https://example.com');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(apiPath, {
        body: JSON.stringify({
          day: '2026-12-08',
          slot: moment('12/08/2026 10:30', 'MM/DD/YYYY HH:mm').toISOString(),
          start: '10:30:00',
          site: 'https://example.com',
        }),
      })
    );
  });

  it('draws no row for a hidden field, sends its value, and sends a range as a number', async () => {
    const http = setup({
      title: 'Rate us',
      inputs: {
        type: 'object',
        properties: {
          rating: { type: 'integer', title: 'Rating', minimum: 0, maximum: 5 },
          source: { type: 'string', title: 'Source', default: 'web-form' },
        },
      },
      ui: { rating: { 'ui:widget': 'range' }, source: { 'ui:widget': 'hidden' } },
    });

    expect(await screen.findByTestId('workflowFormSubmit')).toBeInTheDocument();
    expect(screen.queryByText('Source')).toBeNull();
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '4' } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(apiPath, {
        body: JSON.stringify({ rating: 4, source: 'web-form' }),
      })
    );
  });

  it('draws a checkbox per choice of a multiple-choice list and sends the picks', async () => {
    const http = setup({
      title: 'Interests',
      inputs: {
        type: 'object',
        properties: {
          interests: {
            type: 'array',
            title: 'Interests',
            items: { type: 'string', enum: ['security', 'search'] },
          },
        },
      },
    });

    await userEvent.click(await screen.findByLabelText('search'));
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(apiPath, {
        body: JSON.stringify({ interests: ['search'] }),
      })
    );
  });

  it('edits an object without declared fields as JSON and rejects text that is not JSON', async () => {
    const http = setup({
      title: 'Labels',
      inputs: {
        type: 'object',
        properties: {
          labels: { type: 'object', title: 'Labels', additionalProperties: { type: 'string' } },
        },
      },
    });

    const labels = await screen.findByLabelText('Labels');
    fireEvent.change(labels, { target: { value: '{ "team": ' } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));
    expect(await screen.findByText('Enter a JSON object')).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();

    fireEvent.change(labels, { target: { value: '{ "team": 1 }' } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));
    expect(await screen.findByText(/^team: /)).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();

    fireEvent.change(labels, { target: { value: '{ "team": "core" }' } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(apiPath, {
        body: JSON.stringify({ labels: { team: 'core' } }),
      })
    );
  });

  it('keeps blocking text that is not JSON after its list item moves', async () => {
    const http = setup({
      title: 'Maps',
      inputs: {
        type: 'object',
        properties: {
          maps: {
            type: 'array',
            title: 'Maps',
            items: { type: 'object', additionalProperties: { type: 'string' } },
          },
        },
      },
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Add item' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '{ "a": ' } });
    await userEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByText('Enter a JSON object')).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('masks a password field and sends its value', async () => {
    const http = setup({
      title: 'Token',
      inputs: {
        type: 'object',
        properties: { token: { type: 'string', title: 'Token', format: 'password' } },
      },
    });

    const token = await screen.findByLabelText('Token');
    expect(token).toHaveAttribute('type', 'password');
    expect(token).toHaveAttribute('autocomplete', 'new-password');
    fireEvent.change(token, { target: { value: 'hunter2' } });
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(apiPath, {
        body: JSON.stringify({ token: 'hunter2' }),
      })
    );
  });

  it('picks the same widgets for a field written as a ref', async () => {
    setup({
      title: 'Refs',
      inputs: {
        type: 'object',
        $defs: {
          map: { type: 'object', additionalProperties: { type: 'string' } },
          picks: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
          secret: { type: 'string', format: 'password' },
          tree: { type: 'object', properties: { child: { $ref: '#/$defs/tree' } } },
        },
        properties: {
          labels: { title: 'Labels', $ref: '#/$defs/map' },
          tags: { title: 'Tags', $ref: '#/$defs/picks' },
          token: { title: 'Token', $ref: '#/$defs/secret' },
          tree: { title: 'Tree', $ref: '#/$defs/tree' },
        },
      },
    } as WorkflowFormDefinition);

    expect(await screen.findByLabelText('Labels')).toBeInstanceOf(HTMLTextAreaElement);
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByLabelText('Token')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('keeps a list at its minItems and marks only the list as required', async () => {
    setup({
      title: 'Tags',
      inputs: {
        type: 'object',
        properties: {
          tags: { type: 'array', title: 'Tags', minItems: 1, items: { type: 'string' } },
        },
        required: ['tags'],
      },
    });

    expect(await screen.findByTestId('workflowFormArrayAdd')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove item' })).toBeNull();
    expect(screen.getAllByText('Required')).toHaveLength(1);

    await userEvent.click(screen.getByTestId('workflowFormArrayAdd'));

    expect(screen.getAllByRole('button', { name: 'Remove item' })).toHaveLength(2);
    expect(screen.getAllByText('Required')).toHaveLength(1);
  });

  it('shows Required next to a required checkbox and a choice description above the choices', async () => {
    setup({
      title: 'Terms',
      inputs: {
        type: 'object',
        properties: {
          agree: { type: 'boolean', title: 'I agree' },
          plan: { type: 'string', title: 'Plan', description: 'Pick one', enum: ['a', 'b'] },
        },
        required: ['agree'],
      },
      ui: { plan: { 'ui:widget': 'radio' } },
    });

    expect(await screen.findByLabelText('I agree')).toBeInTheDocument();
    expect(screen.getByText('Required')).toBeInTheDocument();
    // Document order: the description comes before the first choice.
    const ordered = Array.from(document.querySelectorAll('p, input[type="radio"]'));
    expect(ordered.indexOf(screen.getByText('Pick one'))).toBeLessThan(
      ordered.indexOf(screen.getByLabelText('a'))
    );
  });

  it('offers no JSON editor for an object that keeps no keys', async () => {
    setup({
      title: 'Bare',
      inputs: { type: 'object', properties: { meta: { type: 'object', title: 'Meta' } } },
    });

    expect(await screen.findByTestId('workflowFormSubmit')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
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
      } as FormUi,
    });

    expect(await screen.findByRole('heading', { name: payload })).toBeInTheDocument();
    expect(screen.getAllByText(payload, { exact: false }).length).toBeGreaterThan(1);
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined();
  });
});

describe('FormApp conditional fields', () => {
  const conditional: WorkflowFormDefinition = {
    title: 'Send feedback',
    inputs: {
      type: 'object',
      properties: {
        kind: { type: 'string', title: 'Kind', enum: ['bug', 'idea'] },
        summary: { type: 'string', title: 'Summary' },
      },
      required: ['kind'],
      allOf: [
        {
          if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
          then: { properties: { steps: { type: 'string', title: 'Steps' } }, required: ['steps'] },
          else: { properties: { use_case: { type: 'string', title: 'Use case' } } },
        },
      ],
    },
    ui: { kind: { 'ui:widget': 'radio' } },
  };

  it('shows the fields of the active branch right after the field that the rule checks', async () => {
    setup(conditional);
    await screen.findByRole('heading', { name: 'Send feedback' });
    // No kind yet: the `if` requires one, so the `else` branch applies.
    expect(screen.getByLabelText(/Use case/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Steps/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('bug'));

    const steps = await screen.findByLabelText(/Steps/);
    expect(screen.queryByLabelText(/Use case/)).not.toBeInTheDocument();
    const labels = [...document.querySelectorAll('label')].map(({ textContent }) => textContent);
    expect(labels.findIndex((text) => text?.includes('Steps'))).toBeLessThan(
      labels.findIndex((text) => text?.includes('Summary'))
    );
    expect(steps).toBeInTheDocument();
  });

  it('requires a branch field, and posts only the fields of the active branch', async () => {
    const http = setup(conditional);
    await screen.findByRole('heading', { name: 'Send feedback' });

    await userEvent.type(screen.getByLabelText(/Use case/), 'Export to CSV');
    await userEvent.click(screen.getByLabelText('bug'));
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByText('This field is required')).toBeInTheDocument();
    expect(http.post).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText(/Steps/), 'Open the form');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByTestId('workflowFormSubmitted')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith(apiPath, {
      body: JSON.stringify({ kind: 'bug', steps: 'Open the form' }),
    });
  });
});

describe('FormApp with a resume form', () => {
  const resumeTarget: WorkflowFormTarget = {
    kind: 'resume',
    executionId: 'exec-1',
    stepId: 'step-1',
    token: 'resume-token',
  };
  const resumeApiPath = '/internal/workflows/resume/exec-1/step-1';
  const resumeDefinition: WorkflowFormDefinition = {
    title: 'Submit your response',
    description: 'Approve the refund',
    inputs: {
      type: 'object',
      properties: {
        apiKey: { type: 'string', title: 'API key', format: 'password' },
        approved: { type: 'boolean', title: 'Approved' },
      },
      required: ['apiKey'],
    },
  };

  const renderResume = () => {
    const http = httpServiceMock.createSetupContract();
    http.get.mockResolvedValue(resumeDefinition);
    http.post.mockResolvedValue({ submitted: true });
    render(
      <I18nProvider>
        <FormApp http={http} docTitle={docTitle} target={resumeTarget} />
      </I18nProvider>
    );
    return http;
  };

  it('loads the form with the token and renders it like a form', async () => {
    const http = renderResume();

    expect(
      await screen.findByRole('heading', { name: 'Submit your response' })
    ).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledWith(resumeApiPath, { query: { token: 'resume-token' } });
    expect(screen.getByText('Approve the refund')).toBeInTheDocument();
    expect(screen.getByLabelText(/API key/)).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('workflowFormNotice')).toHaveTextContent(PHISHING_NOTICE_AUTHOR);
    expect(screen.getByTestId('workflowFormPoweredBy')).toBeInTheDocument();
  });

  it('submits JSON with the token', async () => {
    const http = renderResume();
    await screen.findByRole('heading', { name: 'Submit your response' });

    await userEvent.type(screen.getByLabelText(/API key/), 'secret');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    await waitFor(() =>
      expect(http.post).toHaveBeenCalledWith(resumeApiPath, {
        query: { token: 'resume-token' },
        body: JSON.stringify({ apiKey: 'secret' }),
      })
    );
    expect(await screen.findByTestId('workflowFormSubmitted')).toBeInTheDocument();
  });

  it.each([400, 404])('shows the not found prompt when the load returns %i', async (status) => {
    const http = httpServiceMock.createSetupContract();
    http.get.mockRejectedValue({ response: { status } });
    render(
      <I18nProvider>
        <FormApp http={http} docTitle={docTitle} target={resumeTarget} />
      </I18nProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Form not available' })).toBeInTheDocument();
  });

  it('shows the not found prompt when the link was used before the submit', async () => {
    const http = renderResume();
    http.post.mockRejectedValue({ response: { status: 404 }, body: { message: 'Used' } });
    await screen.findByRole('heading', { name: 'Submit your response' });

    await userEvent.type(screen.getByLabelText(/API key/), 'secret');
    await userEvent.click(screen.getByTestId('workflowFormSubmit'));

    expect(await screen.findByRole('heading', { name: 'Form not available' })).toBeInTheDocument();
  });
});
