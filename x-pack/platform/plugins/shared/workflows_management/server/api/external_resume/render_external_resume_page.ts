/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const PAGE_TITLE = i18n.translate('workflows.externalResume.pageTitle', {
  defaultMessage: 'Workflow response',
});

const SUCCESS_TITLE = i18n.translate('workflows.externalResume.successTitle', {
  defaultMessage: 'Thank you',
});

const SUCCESS_MESSAGE = i18n.translate('workflows.externalResume.successMessage', {
  defaultMessage: 'Your response was received. You can close this window.',
});

const ERROR_TITLE = i18n.translate('workflows.externalResume.errorTitle', {
  defaultMessage: 'Unable to submit response',
});

const FORM_TITLE = i18n.translate('workflows.externalResume.formTitle', {
  defaultMessage: 'Submit your response',
});

const FORM_SUBMIT_LABEL = i18n.translate('workflows.externalResume.formSubmitLabel', {
  defaultMessage: 'Submit',
});

const FORM_DEFAULT_MESSAGE = i18n.translate('workflows.externalResume.formDefaultMessage', {
  defaultMessage: 'Please provide the requested information below.',
});

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderPage({
  title,
  message,
  isError,
}: {
  title: string;
  message: string;
  isError: boolean;
}): string {
  const accent = isError ? '#BD271E' : '#006BB4';

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>${escapeHtml(PAGE_TITLE)}</title>
    <style>
      *, *::before, *::after {
        box-sizing: border-box;
      }
      :root {
        color-scheme: light;
        font-family: Inter, BlinkMacSystemFont, Helvetica, Arial, sans-serif;
        background: #F5F7FA;
        color: #343741;
      }
      html {
        height: 100%;
      }
      body {
        margin: 0;
        min-height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .card {
        width: 100%;
        max-width: 480px;
        background: #FFFFFF;
        border: 1px solid #D3DAE6;
        border-radius: 6px;
        box-shadow: 0 2px 2px -1px rgba(152, 162, 179, 0.3);
        padding: 32px;
      }
      .brand {
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: #69707D;
        margin-bottom: 16px;
      }
      .status {
        width: 48px;
        height: 48px;
        border-radius: 50%;
        background: ${accent}14;
        color: ${accent};
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 24px;
        margin-bottom: 16px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 24px;
        line-height: 1.25;
        font-weight: 600;
      }
      p {
        margin: 0;
        font-size: 16px;
        line-height: 1.5;
        color: #535966;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="brand">Elastic Workflows</div>
      <div class="status" aria-hidden="true">${isError ? '!' : '✓'}</div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(message)}</p>
    </main>
  </body>
</html>`;
}

export function renderExternalResumeSuccessPage(message = SUCCESS_MESSAGE): string {
  return renderPage({
    title: SUCCESS_TITLE,
    message,
    isError: false,
  });
}

export function renderExternalResumeErrorPage(message: string, title = ERROR_TITLE): string {
  return renderPage({
    title,
    message,
    isError: true,
  });
}

export function renderExternalResumeFormPage({
  title = FORM_TITLE,
  message,
  formActionUrl,
  fieldsHtml,
  notice,
  errors = [],
}: {
  title?: string;
  message?: string;
  formActionUrl: string;
  fieldsHtml: string;
  /** Fixed text shown under the form, such as the workflow page phishing notice. */
  notice?: string;
  /** Validation errors from the last submission, shown above the fields. */
  errors?: string[];
}): string {
  const prompt = message && message.length > 0 ? message : FORM_DEFAULT_MESSAGE;
  const errorsHtml =
    errors.length > 0
      ? `<div class="errors" role="alert"><ul>${errors
          .map((error) => `<li>${escapeHtml(error)}</li>`)
          .join('')}</ul></div>`
      : '';
  const noticeHtml = notice ? `<p class="notice">${escapeHtml(notice)}</p>` : '';

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>${escapeHtml(PAGE_TITLE)}</title>
    <style>
      *, *::before, *::after {
        box-sizing: border-box;
      }
      :root {
        color-scheme: light;
        font-family: Inter, BlinkMacSystemFont, Helvetica, Arial, sans-serif;
        background: #F5F7FA;
        color: #343741;
      }
      html {
        height: 100%;
      }
      body {
        margin: 0;
        min-height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .card {
        width: 100%;
        max-width: 560px;
        background: #FFFFFF;
        border: 1px solid #D3DAE6;
        border-radius: 6px;
        box-shadow: 0 2px 2px -1px rgba(152, 162, 179, 0.3);
        padding: 32px;
      }
      .brand {
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: #69707D;
        margin-bottom: 16px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 24px;
        line-height: 1.25;
        font-weight: 600;
      }
      .intro {
        margin: 0 0 24px;
        font-size: 16px;
        line-height: 1.5;
        color: #535966;
        white-space: pre-wrap;
      }
      form {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .field-checkbox {
        flex-direction: row;
        align-items: flex-start;
        gap: 8px;
      }
      .field-label {
        font-size: 14px;
        font-weight: 600;
        color: #343741;
      }
      .field-help {
        margin: 0;
        font-size: 13px;
        line-height: 1.4;
        color: #69707D;
      }
      input[type="text"],
      input[type="password"],
      input[type="number"],
      select,
      textarea {
        width: 100%;
        font: inherit;
        padding: 10px 12px;
        border: 1px solid #D3DAE6;
        border-radius: 4px;
        background: #FFFFFF;
      }
      textarea {
        resize: vertical;
        min-height: 96px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
      button {
        align-self: flex-start;
        margin-top: 8px;
        font: inherit;
        font-weight: 600;
        color: #FFFFFF;
        background: #006BB4;
        border: none;
        border-radius: 4px;
        padding: 10px 16px;
        cursor: pointer;
      }
      button:hover {
        background: #005A9E;
      }
      .errors {
        margin: 0 0 16px;
        padding: 12px 16px;
        border: 1px solid #BD271E;
        border-radius: 4px;
        background: #F8E9E9;
        color: #BD271E;
        font-size: 14px;
      }
      .errors ul {
        margin: 0;
        padding-left: 16px;
      }
      .notice {
        margin: 24px 0 0;
        font-size: 12px;
        line-height: 1.4;
        color: #69707D;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="brand">Elastic Workflows</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="intro">${escapeHtml(prompt)}</p>
      ${errorsHtml}
      <form method="POST" action="${escapeHtml(formActionUrl)}">
        ${fieldsHtml}
        <button type="submit">${escapeHtml(FORM_SUBMIT_LABEL)}</button>
      </form>
      ${noticeHtml}
    </main>
  </body>
</html>`;
}
