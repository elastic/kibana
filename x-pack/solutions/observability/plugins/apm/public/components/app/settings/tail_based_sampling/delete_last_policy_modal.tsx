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
  policyName: string;
  isLoading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Asked before deleting the last saved policy. That delete turns sampling off and removes the
 * config right away, so it can't be undone with Cancel like other deletes.
 */
export function DeleteLastPolicyModal({ policyName, isLoading, onCancel, onConfirm }: Props) {
  const titleId = useGeneratedHtmlId({ prefix: 'apmTailBasedSamplingDeleteLastPolicyModalTitle' });

  return (
    <EuiConfirmModal
      data-test-subj="apmTailBasedSamplingDeleteLastPolicyModal"
      aria-labelledby={titleId}
      titleProps={{ id: titleId }}
      title={i18n.translate('xpack.apm.tailBasedSampling.deleteLastModal.title', {
        defaultMessage: 'Delete {name}?',
        values: { name: policyName },
      })}
      onCancel={onCancel}
      onConfirm={onConfirm}
      isLoading={isLoading}
      buttonColor="danger"
      cancelButtonText={i18n.translate('xpack.apm.tailBasedSampling.deleteLastModal.cancel', {
        defaultMessage: 'Cancel',
      })}
      confirmButtonText={i18n.translate('xpack.apm.tailBasedSampling.deleteLastModal.confirm', {
        defaultMessage: 'Delete',
      })}
      defaultFocusedButton="cancel"
    >
      <p>
        {i18n.translate('xpack.apm.tailBasedSampling.deleteLastModal.cantUndo', {
          defaultMessage: 'Deleting {name} can’t be undone.',
          values: { name: policyName },
        })}
      </p>
      <p>
        {i18n.translate('xpack.apm.tailBasedSampling.deleteLastModal.turnsSamplingOff', {
          defaultMessage: 'Sampling will be turned off automatically.',
        })}
      </p>
    </EuiConfirmModal>
  );
}
