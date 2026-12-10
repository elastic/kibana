/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiConfirmModal,
  EuiFieldText,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { OWNERSHIP_PURGE_CONFIRMATION } from '@kbn/nightshift-investigations-plugin/common';
import { SettingsSectionRow } from './settings_section';
import { useOwnershipPurgePreview, usePurgeOwnership } from './use_ownership_purge';

/** Deletes every team and service of the space, e.g. to start ownership again from a clean slate. */
export const OwnershipPurgeSection = ({ canManage }: { canManage: boolean }) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const preview = useOwnershipPurgePreview(isModalOpen);
  const { mutate: purge, isLoading: isPurging } = usePurgeOwnership();

  const canConfirm =
    canManage && !isPurging && !!preview.data && confirmation === OWNERSHIP_PURGE_CONFIRMATION;

  const closeModal = () => {
    setIsModalOpen(false);
    setConfirmation('');
  };

  return (
    <>
      <SettingsSectionRow
        data-test-subj="nightshiftOwnershipPurgeSection"
        title={i18n.translate('xpack.nightshift.settings.ownershipPurge.sectionTitle', {
          defaultMessage: 'Purge teams and services',
        })}
        description={
          <p>
            <FormattedMessage
              id="xpack.nightshift.settings.ownershipPurge.description"
              defaultMessage="Permanently delete every team and service in this space, with their suggestions, evidence and who accepted what. Also clears team assignments on automations. Wiki pages, connectors and scan history are not touched. There is no undo."
            />
          </p>
        }
      >
        <EuiToolTip
          content={
            !canManage
              ? i18n.translate('xpack.nightshift.settings.ownershipPurge.privilegeTooltip', {
                  defaultMessage:
                    'Purging requires the nightshift Manage and Configure privileges.',
                })
              : undefined
          }
        >
          <span tabIndex={!canManage ? 0 : undefined}>
            <EuiButton
              data-test-subj="nightshiftOwnershipPurgeButton"
              size="s"
              color="danger"
              iconType="trash"
              isLoading={isPurging}
              isDisabled={!canManage}
              onClick={() => setIsModalOpen(true)}
            >
              <FormattedMessage
                id="xpack.nightshift.settings.ownershipPurge.buttonLabel"
                defaultMessage="Purge teams and services"
              />
            </EuiButton>
          </span>
        </EuiToolTip>
      </SettingsSectionRow>
      {isModalOpen && (
        <EuiConfirmModal
          data-test-subj="nightshiftOwnershipPurgeModal"
          aria-label={i18n.translate('xpack.nightshift.settings.ownershipPurge.confirmAriaLabel', {
            defaultMessage: 'Confirm permanent purge of teams and services',
          })}
          title={i18n.translate('xpack.nightshift.settings.ownershipPurge.confirmTitle', {
            defaultMessage: 'Permanently purge teams and services?',
          })}
          onCancel={closeModal}
          onConfirm={() => {
            closeModal();
            purge();
          }}
          cancelButtonText={i18n.translate(
            'xpack.nightshift.settings.ownershipPurge.cancelButtonLabel',
            { defaultMessage: 'Cancel' }
          )}
          confirmButtonText={i18n.translate(
            'xpack.nightshift.settings.ownershipPurge.confirmButtonLabel',
            { defaultMessage: 'Purge permanently' }
          )}
          confirmButtonDisabled={!canConfirm}
          buttonColor="danger"
          initialFocus="[data-test-subj='nightshiftOwnershipPurgeConfirmation']"
        >
          <EuiText size="s">
            {preview.isLoading && <EuiLoadingSpinner size="m" />}
            {preview.isError && (
              <p data-test-subj="nightshiftOwnershipPurgePreviewError">
                <FormattedMessage
                  id="xpack.nightshift.settings.ownershipPurge.previewError"
                  defaultMessage="Could not count what would be deleted."
                />
              </p>
            )}
            {preview.data && (
              <p data-test-subj="nightshiftOwnershipPurgeCounts">
                <FormattedMessage
                  id="xpack.nightshift.settings.ownershipPurge.confirmDescription"
                  defaultMessage="{teams, plural, one {# team} other {# teams}} and {services, plural, one {# service} other {# services}}, including their suggestions, evidence and who accepted what, will be deleted for this space. Team assignments on automations are cleared. Wiki pages, connectors and scan history are not touched. This cannot be undone."
                  values={{ teams: preview.data.teams, services: preview.data.services }}
                />
              </p>
            )}
          </EuiText>
          <EuiFormRow
            label={i18n.translate('xpack.nightshift.settings.ownershipPurge.confirmationLabel', {
              defaultMessage: 'Type {confirmation} to confirm',
              values: { confirmation: OWNERSHIP_PURGE_CONFIRMATION },
            })}
          >
            <EuiFieldText
              data-test-subj="nightshiftOwnershipPurgeConfirmation"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              maxLength={100}
              disabled={isPurging}
            />
          </EuiFormRow>
        </EuiConfirmModal>
      )}
    </>
  );
};
