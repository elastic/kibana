/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiFlexItem,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { useState, useCallback } from 'react';

import type { ObservablePost } from '../../../common/types/api/observable/v1';
import type { CaseUI } from '../../../common';
import { useCasesContext } from '../cases_context/use_cases_context';
import * as i18n from './translations';
import { usePostObservable } from '../../containers/use_post_observables';
import { ObservableForm, type ObservableFormProps } from './observable_form';
import { useCasesFeatures } from '../../common/use_cases_features';
import {
  getTotalObservables,
  isAtObservablesLimit,
  useObservablesLimit,
} from './observables_limit';

export interface AddObservableProps {
  caseData: CaseUI;
}

const getDisabledReason = ({
  isObservablesEnabled,
  totalObservables,
  observablesLimit,
}: {
  isObservablesEnabled: boolean;
  totalObservables: number;
  observablesLimit: number;
}): string | undefined => {
  if (!isObservablesEnabled) {
    return i18n.PLATINUM_NOTICE;
  }
  return isAtObservablesLimit(totalObservables, observablesLimit)
    ? i18n.getLimitReachedTitle(totalObservables, observablesLimit)
    : undefined;
};

const AddObservableComponent: React.FC<AddObservableProps> = ({ caseData }) => {
  const { permissions } = useCasesContext();
  const [isModalVisible, setIsModalVisible] = useState(false);
  const { isLoading, mutateAsync: postObservable } = usePostObservable(caseData.id);
  const { observablesAuthorized: isObservablesEnabled } = useCasesFeatures();
  const observablesLimit = useObservablesLimit();
  const totalObservables = getTotalObservables(caseData);
  const isAtLimit = isAtObservablesLimit(totalObservables, observablesLimit);

  const closeModal = () => setIsModalVisible(false);
  const showModal = () => setIsModalVisible(true);

  const handleCreateObservable = useCallback(
    async (observable: ObservablePost) => {
      const { added } = await postObservable({
        observable,
      });

      // A skipped observable keeps the form open, with its value, so it can be corrected.
      if (added.length > 0) {
        closeModal();
      }
    },
    [postObservable]
  );

  const modalTitleId = useGeneratedHtmlId();

  return permissions.create && permissions.update ? (
    <EuiFlexItem grow={false}>
      <EuiButton
        size="s"
        disabled={!isObservablesEnabled || isAtLimit}
        title={getDisabledReason({ isObservablesEnabled, totalObservables, observablesLimit })}
        data-test-subj="cases-observables-add"
        iconType="plusCircle"
        onClick={showModal}
      >
        {i18n.ADD_OBSERVABLE}
      </EuiButton>
      {isModalVisible && (
        <EuiModal
          data-test-subj="cases-observables-add-modal"
          onClose={closeModal}
          aria-labelledby={modalTitleId}
        >
          <EuiModalHeader>
            <EuiModalHeaderTitle id={modalTitleId}>{i18n.ADD_OBSERVABLE}</EuiModalHeaderTitle>
          </EuiModalHeader>
          <EuiModalBody>
            <ObservableForm
              isLoading={isLoading}
              onSubmit={handleCreateObservable as ObservableFormProps['onSubmit']}
              onCancel={closeModal}
            />
          </EuiModalBody>
        </EuiModal>
      )}
    </EuiFlexItem>
  ) : null;
};

AddObservableComponent.displayName = 'AddObservable';

export const AddObservable = React.memo(AddObservableComponent);
