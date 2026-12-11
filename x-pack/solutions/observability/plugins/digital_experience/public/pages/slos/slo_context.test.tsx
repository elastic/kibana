/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { SloProvider, useSlos } from './slo_context';

jest.mock('../../hooks/use_kibana_services');
jest.mock('./create_slo_flyout', () => ({
  CreateSloFlyout: ({
    onEditInSloEditor,
  }: {
    onEditInSloEditor?: (slo: { name: string }) => void;
  }) => (
    <button
      data-test-subj="mockCreateFlyoutEdit"
      onClick={() => onEditInSloEditor?.({ name: 'Good LCP (shop)' })}
    >
      edit
    </button>
  ),
}));

const Consumer = () => {
  const { openCreateSlo, slosRevision } = useSlos();
  return (
    <>
      <button data-test-subj="open" onClick={() => openCreateSlo({ serviceName: 'shop' })}>
        open
      </button>
      <span data-test-subj="revision">{slosRevision}</span>
    </>
  );
};

const mockServices = (slo: unknown) =>
  jest.mocked(useKibanaServices).mockReturnValue({
    slo,
    application: { capabilities: { slo: { read: true, write: true } } },
  } as unknown as ReturnType<typeof useKibanaServices>);

describe('SloProvider', () => {
  it('opens the SLO editor with the SLO of the template, and loads the SLOs again when it closes', () => {
    const getCreateSLOFormFlyout = jest.fn(
      ({ onClose }: { initialValues: unknown; onClose: () => void }) => (
        <button data-test-subj="mockSloEditor" onClick={onClose}>
          editor
        </button>
      )
    );
    mockServices({ getCreateSLOFormFlyout, getSLODetailsFlyout: () => null });
    render(
      <SloProvider>
        <Consumer />
      </SloProvider>
    );

    fireEvent.click(screen.getByTestId('open'));
    fireEvent.click(screen.getByTestId('mockCreateFlyoutEdit'));

    // Ours gives way to the editor, which starts from the values of the template.
    expect(screen.queryByTestId('mockCreateFlyoutEdit')).not.toBeInTheDocument();
    expect(getCreateSLOFormFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ initialValues: { name: 'Good LCP (shop)' } }),
      expect.anything()
    );
    expect(screen.getByTestId('revision')).toHaveTextContent('0');

    fireEvent.click(screen.getByTestId('mockSloEditor'));

    expect(screen.queryByTestId('mockSloEditor')).not.toBeInTheDocument();
    expect(screen.getByTestId('revision')).toHaveTextContent('1');
  });
});
