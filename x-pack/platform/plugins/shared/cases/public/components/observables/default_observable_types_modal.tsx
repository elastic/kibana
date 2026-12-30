/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiModal,
  EuiModalBody,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { useConfigureCasesNavigation } from '../../common/navigation/hooks';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { useCasesContext } from '../cases_context/use_cases_context';
import { EXTRACT_OBSERVABLES_LABEL } from '../create/translations';
import { toObservableTypeRows } from '../observable_types/observable_type_rows';
import * as i18n from './translations';

/**
 * Renders a gear icon that opens a modal with the fields that auto-extraction reads for each observable type.
 */
export const DefaultObservableTypesModal = () => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const onButtonClick = () => setIsModalOpen((isOpen) => !isOpen);
  const onCancel = useCallback(() => setIsModalOpen(false), []);

  const { permissions } = useCasesContext();
  const { data: configuration } = useGetCaseConfiguration();
  const { getConfigureCasesUrl, navigateToConfigureCases } = useConfigureCasesNavigation();

  const onManageClick = useCallback(
    (event: React.MouseEvent) => {
      event.preventDefault();
      navigateToConfigureCases();
    },
    [navigateToConfigureCases]
  );

  const extractedTypes = useMemo(
    () =>
      toObservableTypeRows({
        observableTypes: configuration.observableTypes,
        observableTypeSettings: configuration.observableTypeSettings ?? [],
      }).map(({ key, label, paths }) => ({
        key,
        label,
        fields: paths.filter(({ enabled }) => enabled).map(({ path }) => path),
      })),
    [configuration.observableTypes, configuration.observableTypeSettings]
  );

  const modalTitleId = useGeneratedHtmlId();
  const modal = useMemo(
    () => (
      <EuiModal
        css={{ width: '600px' }}
        id={modalTitleId}
        onClose={onCancel}
        aria-labelledby={modalTitleId}
      >
        <EuiModalHeader>
          <EuiModalHeaderTitle
            id={modalTitleId}
            size="s"
            data-test-subj="default-observable-types-modal-header-title"
          >
            {EXTRACT_OBSERVABLES_LABEL}
          </EuiModalHeaderTitle>
        </EuiModalHeader>
        <EuiModalBody data-test-subj="default-observable-types-modal-body">
          <EuiText size="s">{i18n.DEFAULT_OBSERVABLE_TYPES_MODAL_DESCRIPTION}</EuiText>
          <EuiSpacer size="s" />
          <EuiFlexGroup direction="column" gutterSize="s">
            {extractedTypes.map(({ key, label, fields }) => (
              <EuiFlexItem grow={false} key={key} data-test-subj={`default-observable-type-${key}`}>
                <EuiTitle size="xxs">
                  <strong>{label}</strong>
                </EuiTitle>
                <EuiSpacer size="xs" />

                {fields.length > 0 ? (
                  <EuiFlexGroup gutterSize="xs" wrap>
                    {fields.map((field) => (
                      <EuiFlexItem grow={false} key={field}>
                        <EuiBadge color="hollow">{field}</EuiBadge>
                      </EuiFlexItem>
                    ))}
                  </EuiFlexGroup>
                ) : (
                  <EuiText size="s" color="subdued">
                    {i18n.NOT_AUTO_EXTRACTED}
                  </EuiText>
                )}
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
          {permissions.settings ? (
            <>
              <EuiSpacer size="m" />
              <EuiText size="s">
                <EuiLink
                  href={getConfigureCasesUrl()}
                  onClick={onManageClick}
                  data-test-subj="default-observable-types-modal-manage-link"
                >
                  {i18n.MANAGE_IN_CASE_SETTINGS}
                </EuiLink>
              </EuiText>
            </>
          ) : null}
        </EuiModalBody>
      </EuiModal>
    ),
    [
      extractedTypes,
      getConfigureCasesUrl,
      onCancel,
      onManageClick,
      modalTitleId,
      permissions.settings,
    ]
  );

  return (
    <>
      <EuiToolTip
        content={i18n.DEFAULT_OBSERVABLE_TYPES_MODAL_BUTTON_ARIA_LABEL}
        disableScreenReaderOutput
      >
        <EuiButtonIcon
          iconType="gear"
          onClick={onButtonClick}
          size="s"
          color="text"
          data-test-subj="default-observable-types-modal-button"
          aria-label={i18n.DEFAULT_OBSERVABLE_TYPES_MODAL_BUTTON_ARIA_LABEL}
        />
      </EuiToolTip>
      {isModalOpen && modal}
    </>
  );
};

DefaultObservableTypesModal.displayName = 'DefaultObservableTypesModal';
