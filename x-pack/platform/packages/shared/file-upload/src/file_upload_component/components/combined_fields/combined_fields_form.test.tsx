/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import type { MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import type { FileAnalysis } from '../../../../file_upload_manager';
import { CombinedFieldsForm } from './combined_fields_form';

const renderForm = (mappings: MappingTypeMapping) =>
  render(
    <I18nProvider>
      <CombinedFieldsForm
        mappings={mappings}
        pipelines={[]}
        onMappingsChange={jest.fn()}
        onPipelinesChange={jest.fn()}
        combinedFields={[]}
        onCombinedFieldsChange={jest.fn()}
        isDisabled={false}
        filesStatus={[{ fileName: 'parks.csv', results: null } as FileAnalysis]}
      />
    </I18nProvider>
  );

describe('CombinedFieldsForm', () => {
  it('enables the semantic text button when the mappings have a text field', () => {
    renderForm({ properties: { description: { type: 'text' } } });

    expect(screen.getByTestId('fileUploadAddSemanticTextFieldButton')).toBeEnabled();
  });

  it('disables the semantic text button and explains why when there are only keyword fields', async () => {
    renderForm({ properties: { name: { type: 'keyword' } } });

    const button = screen.getByTestId('fileUploadAddSemanticTextFieldButton');
    expect(button).toBeDisabled();

    await userEvent.hover(button.parentElement as HTMLElement);
    expect(
      await screen.findByText(
        "Semantic text needs a text field. Change a field's type to text in the mappings to enable this."
      )
    ).toBeInTheDocument();
  });
});
