/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { OwnershipPurgeSection } from './ownership_purge_section';
import { useOwnershipPurgePreview, usePurgeOwnership } from './use_ownership_purge';

jest.mock('./use_ownership_purge');

const purge = jest.fn();

const renderSection = (canManage = true) =>
  render(
    <I18nProvider>
      <OwnershipPurgeSection canManage={canManage} />
    </I18nProvider>
  );

describe('OwnershipPurgeSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useOwnershipPurgePreview).mockReturnValue({
      data: { teams: 3, services: 12 },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useOwnershipPurgePreview>);
    jest.mocked(usePurgeOwnership).mockReturnValue({
      mutate: purge,
      isLoading: false,
    } as unknown as ReturnType<typeof usePurgeOwnership>);
  });

  it('shows a danger button and no dialog until it is clicked', () => {
    renderSection();

    expect(screen.getByTestId('nightshiftOwnershipPurgeButton')).toHaveTextContent(
      'Purge teams and services'
    );
    expect(screen.queryByTestId('nightshiftOwnershipPurgeModal')).not.toBeInTheDocument();
    expect(useOwnershipPurgePreview).toHaveBeenLastCalledWith(false);
  });

  it('is disabled without privileges', () => {
    renderSection(false);

    expect(screen.getByTestId('nightshiftOwnershipPurgeButton')).toBeDisabled();
  });

  it('confirms with the counts first and purges only after the word is typed', () => {
    renderSection();
    fireEvent.click(screen.getByTestId('nightshiftOwnershipPurgeButton'));

    expect(useOwnershipPurgePreview).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('nightshiftOwnershipPurgeCounts')).toHaveTextContent(
      '3 teams and 12 services, including their suggestions, evidence and who accepted what, will be deleted for this space. Team assignments on automations are cleared. Wiki pages, connectors and scan history are not touched. This cannot be undone.'
    );
    const confirm = screen.getByTestId('confirmModalConfirmButton');
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByTestId('nightshiftOwnershipPurgeConfirmation'), {
      target: { value: 'PURGE' },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    expect(purge).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nightshiftOwnershipPurgeModal')).not.toBeInTheDocument();
  });

  it('does nothing on cancel', () => {
    renderSection();
    fireEvent.click(screen.getByTestId('nightshiftOwnershipPurgeButton'));
    fireEvent.change(screen.getByTestId('nightshiftOwnershipPurgeConfirmation'), {
      target: { value: 'PURGE' },
    });
    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));

    expect(purge).not.toHaveBeenCalled();
    expect(screen.queryByTestId('nightshiftOwnershipPurgeModal')).not.toBeInTheDocument();
  });
});
