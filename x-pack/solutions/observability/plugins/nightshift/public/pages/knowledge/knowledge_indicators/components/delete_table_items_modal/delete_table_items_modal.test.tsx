/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { KnowledgeIndicator } from '@kbn/nightshift-ai';
import { DeleteTableItemsModal } from './delete_table_items_modal';

const QUERY: KnowledgeIndicator = {
  kind: 'query',
  query: { id: 'q-1', title: 'Errors', esql: { query: 'FROM logs' }, description: '' },
  rule: { backed: true, id: 'q-1' },
  source_id: 'source-1',
};

const renderModal = (props: Partial<React.ComponentProps<typeof DeleteTableItemsModal>> = {}) =>
  render(
    <I18nProvider>
      <DeleteTableItemsModal
        title="Title"
        items={[QUERY]}
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
        {...props}
      />
    </I18nProvider>
  );

describe('DeleteTableItemsModal', () => {
  it('warns that a delete is permanent', () => {
    renderModal();

    expect(
      screen.getByText('This will permanently delete the selected items.')
    ).toBeInTheDocument();
    expect(screen.getByText('This action cannot be undone.')).toBeInTheDocument();
    expect(
      screen.getByTestId('significantEventsAppDeleteTableItemsModalDeleteButton')
    ).toHaveTextContent('Delete');
  });

  it('drops the permanent-delete warning for an action that can be taken back', () => {
    renderModal({
      reversibleAction: { confirmLabel: 'Stop watching', consequence: 'Nothing watches it.' },
    });

    expect(screen.getByText('Nothing watches it.')).toBeInTheDocument();
    expect(screen.queryByText('This action cannot be undone.')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('significantEventsAppDeleteTableItemsModalDeleteButton')
    ).toHaveTextContent('Stop watching');
  });
});
