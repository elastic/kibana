/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { BulkDeleteConfirmModal } from './bulk_delete_confirm_modal';

const renderModal = ({
  fieldNames,
  isFixedSchema = false,
}: {
  fieldNames: string[];
  isFixedSchema?: boolean;
}) =>
  render(
    <I18nProvider>
      <EuiProvider>
        <BulkDeleteConfirmModal
          fieldNames={fieldNames}
          isFixedSchema={isFixedSchema}
          onCancel={jest.fn()}
          onConfirm={jest.fn()}
        />
      </EuiProvider>
    </I18nProvider>
  );

describe('BulkDeleteConfirmModal', () => {
  it('shows only the count and does not list the field names for a bulk delete', () => {
    const { getByTestId, queryByText } = renderModal({
      fieldNames: ['order_id', 'customer_name', 'email'],
    });

    expect(getByTestId('dataFederationMappingEditorConfirmBulkRemovePrompt')).toHaveTextContent(
      'Are you sure you want to delete the mappings for 3 fields?'
    );
    expect(queryByText('order_id')).toBeNull();
    expect(queryByText('customer_name')).toBeNull();
    expect(queryByText('email')).toBeNull();
    expect(document.querySelector('li')).toBeNull();
  });

  it('names the field when only one is deleted', () => {
    const { getByTestId } = renderModal({ fieldNames: ['order_id'] });

    expect(getByTestId('dataFederationMappingEditorConfirmBulkRemovePrompt')).toHaveTextContent(
      'Are you sure you want to delete the mapping for "order_id"?'
    );
  });

  it('says fields without a mapping are still inferred when the schema is not fixed', () => {
    const { getByTestId } = renderModal({ fieldNames: ['a', 'b'], isFixedSchema: false });

    expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveNote')).toHaveTextContent(
      'Fields without a mapping are still inferred at query time.'
    );
  });

  it('says fields without a mapping are no longer queryable when the schema is fixed', () => {
    const { getByTestId } = renderModal({ fieldNames: ['a', 'b'], isFixedSchema: true });

    expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveNote')).toHaveTextContent(
      'Fields without a mapping will no longer be available in queries.'
    );
    expect(getByTestId('dataFederationMappingEditorConfirmBulkRemoveNote')).not.toHaveTextContent(
      'inferred'
    );
  });
});
