/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiSpacer } from '@elastic/eui';
import type { IndicesFieldDefaults } from '../../../common/profile_restrictions';
import type { BoostAvailability, IndicesBoostProfile } from '../../../common/types';
import { OFF_LABEL, ON_LABEL } from '../../translations';
import { ConfirmModal } from '../modals/confirm_modal';
import type { ModalTableColumn } from '../modals/modal_table';
import { ModalTable } from '../modals/modal_table';
import type { IndicesOptionField } from './indices_options';
import {
  ONE_EXTRA_COPY_LABEL,
  PINNED_LABEL,
  PREWARM_LABEL,
  RESET_OPTIONS_AFTER_COLUMN,
  RESET_OPTIONS_BODY,
  RESET_OPTIONS_CONFIRM,
  RESET_OPTIONS_OPTION_COLUMN,
  RESET_OPTIONS_SAVED_COLUMN,
  RESET_OPTIONS_TABLE_LABEL,
  RESET_OPTIONS_TITLE,
  RESET_OPTIONS_UNKNOWN_LABEL,
} from './translations';

const OPTION_LABELS: Record<IndicesOptionField, string> = {
  availability: ONE_EXTRA_COPY_LABEL,
  prewarm: PREWARM_LABEL,
  pinned: PINNED_LABEL,
};

const toOnOff = (value: boolean | BoostAvailability | undefined) =>
  value === true || value === 'one_extra_copy' ? ON_LABEL : OFF_LABEL;

export interface ResetOptionsModalProps {
  profile: IndicesBoostProfile;
  options: readonly IndicesOptionField[];
  defaults: IndicesFieldDefaults;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Confirms saving an edit that resets read-only options to the default. */
export const ResetOptionsModal = ({
  profile,
  options,
  defaults,
  onCancel,
  onConfirm,
}: ResetOptionsModalProps) => {
  const columns: ReadonlyArray<ModalTableColumn<IndicesOptionField>> = [
    { id: 'option', name: RESET_OPTIONS_OPTION_COLUMN, render: (option) => OPTION_LABELS[option] },
    { id: 'saved', name: RESET_OPTIONS_SAVED_COLUMN, render: (option) => toOnOff(profile[option]) },
    {
      id: 'after',
      name: RESET_OPTIONS_AFTER_COLUMN,
      render: (option) =>
        defaults[option] === undefined ? RESET_OPTIONS_UNKNOWN_LABEL : toOnOff(defaults[option]),
    },
  ];

  return (
    <ConfirmModal
      title={RESET_OPTIONS_TITLE}
      description={RESET_OPTIONS_BODY}
      confirmButtonText={RESET_OPTIONS_CONFIRM}
      onCancel={onCancel}
      onConfirm={onConfirm}
      data-test-subj="searchBoostProfileFlyoutResetConfirm"
    >
      <EuiSpacer size="l" />
      <ModalTable
        aria-label={RESET_OPTIONS_TABLE_LABEL}
        columns={columns}
        items={options}
        getRowId={(option) => option}
        data-test-subj="searchBoostProfileFlyoutResetTable"
      />
    </ConfirmModal>
  );
};
