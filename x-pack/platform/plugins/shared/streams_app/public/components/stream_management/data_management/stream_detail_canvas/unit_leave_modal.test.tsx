/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { UnitLeaveModal, type UnitLeaveModalProps } from './unit_leave_modal';

const renderModal = (props: Partial<UnitLeaveModalProps> = {}) =>
  render(
    <UnitLeaveModal
      changeCount={3}
      newSourceNames={[]}
      isSaveBlocked={false}
      onStay={jest.fn()}
      onSave={jest.fn()}
      onDiscard={jest.fn()}
      onDiscarded={jest.fn()}
      {...props}
    />
  );

describe('UnitLeaveModal', () => {
  it('refers to one change in the singular', () => {
    renderModal({ changeCount: 1 });
    expect(screen.getByText('You have 1 unsaved change')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Review and save to apply it to your ingest, or discard it to keep the map as it was last saved.'
      )
    ).toBeInTheDocument();
  });

  it('refers to several changes in the plural', () => {
    renderModal();
    expect(screen.getByText('You have 3 unsaved changes')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Review and save to apply them to your ingest, or discard them to keep the map as it was last saved.'
      )
    ).toBeInTheDocument();
  });
});
