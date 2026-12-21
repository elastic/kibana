/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import type { FormInputs } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';
import { WorkflowForm } from './lazy_workflow_form';

describe('WorkflowForm', () => {
  it('draws the form once its chunk has loaded', async () => {
    render(
      <I18nProvider>
        <WorkflowForm
          schema={
            { properties: { severity: { type: 'string', title: 'Severity' } } } satisfies FormInputs
          }
          formData={{}}
          onChange={jest.fn()}
        />
      </I18nProvider>
    );

    expect(await screen.findByLabelText('Severity')).toBeInTheDocument();
  });
});
