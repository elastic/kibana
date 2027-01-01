/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiConfirmModal, useGeneratedHtmlId } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

interface Props {
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Asked before the first save. Saving always turns sampling on, so the user agrees to that
 * before any trace is dropped.
 */
export function EnableSamplingModal({ isLoading, onCancel, onConfirm }: Props) {
  const titleId = useGeneratedHtmlId({ prefix: 'apmTailBasedSamplingEnableModalTitle' });

  return (
    <EuiConfirmModal
      data-test-subj="apmTailBasedSamplingEnableModal"
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.apm.tailBasedSampling.enableModal.title', {
        defaultMessage: 'Apply and enable sampling?',
      })}
      onCancel={onCancel}
      onConfirm={onConfirm}
      isLoading={isLoading}
      cancelButtonText={i18n.translate('xpack.apm.tailBasedSampling.enableModal.cancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate('xpack.apm.tailBasedSampling.enableModal.confirm', {
        defaultMessage: 'Apply and enable sampling',
      })}
      defaultFocusedButton="confirm"
    >
      <p>
        {i18n.translate('xpack.apm.tailBasedSampling.enableModal.body', {
          defaultMessage:
            'Your policies will be saved and sampling will be enabled. Only traces that match a policy are kept. Other traces are dropped.',
        })}
      </p>
    </EuiConfirmModal>
  );
}
