/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FieldsTableTool } from '.';

jest.mock('../../../../shared/components/tools_flyout_header', () => ({
  ToolsFlyoutHeader: ({
    title,
    label,
    iconType,
    onTitleClick,
  }: {
    title: string;
    label?: string;
    iconType?: string;
    onTitleClick?: () => void;
  }) => (
    <button
      type="button"
      data-test-subj="mockToolsFlyoutHeader"
      data-title={title}
      data-label={label}
      data-icon-type={iconType}
      onClick={onTitleClick}
    />
  ),
}));

jest.mock('../../../../../cloud_security_posture/components/csp_details/fields_table_tab', () => ({
  FieldsTableTab: ({
    document,
    tableStorageKey,
  }: {
    document: Record<string, unknown>;
    tableStorageKey?: string;
  }) => (
    <div
      data-test-subj="mockFieldsTableTab"
      data-document={JSON.stringify(document)}
      data-table-storage-key={tableStorageKey ?? ''}
    />
  ),
}));

const document = { 'entity.id': 'entity-1', 'entity.name': 'my-entity' };

describe('FieldsTableTool', () => {
  it('renders the header with the generic entity icon and the fields table for the document', () => {
    render(
      <FieldsTableTool document={document} tableStorageKey="pins-key" entityName="my-entity" />
    );

    const header = screen.getByTestId('mockToolsFlyoutHeader');
    expect(header).toHaveAttribute('data-title', 'Fields');
    expect(header).toHaveAttribute('data-label', 'my-entity');
    expect(header).toHaveAttribute('data-icon-type', 'globe');

    const table = screen.getByTestId('mockFieldsTableTab');
    expect(table).toHaveAttribute('data-document', JSON.stringify(document));
    expect(table).toHaveAttribute('data-table-storage-key', 'pins-key');
  });

  it('reopens the originating entity when the header title is clicked', () => {
    const onShowEntity = jest.fn();
    render(
      <FieldsTableTool document={document} entityName="my-entity" onShowEntity={onShowEntity} />
    );

    fireEvent.click(screen.getByTestId('mockToolsFlyoutHeader'));

    expect(onShowEntity).toHaveBeenCalledTimes(1);
  });
});
