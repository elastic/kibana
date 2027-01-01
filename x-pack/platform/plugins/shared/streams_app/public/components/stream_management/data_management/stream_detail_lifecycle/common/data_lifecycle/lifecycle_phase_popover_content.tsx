/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { capitalize } from 'lodash';
import {
  FrozenDefaultRepositoryRequiredCallout,
  FrozenEnterpriseRequiredCallout,
} from '@kbn/data-lifecycle-phases';
import { formatBytes } from '../../helpers/format_bytes';
import { isZeroAge } from '../../../../../../util/format_size_units';

export interface LifecyclePhasePopoverContentProps {
  isDelete?: boolean;
  /** Id of the popover title, which labels the popover. */
  titleId: string;
  closePopover: () => void;
  description?: string;
  docsCount?: number;
  isReadOnly?: boolean;
  showEnterpriseCallout?: boolean;
  onUpgradeEnterprise?: () => void;
  showDefaultRepositoryCallout?: boolean;
  onCreateDefaultRepository?: () => void;
  createDefaultRepositoryHref?: string;
  manageRepositoriesUrl?: string;
  hasExistingRepositories?: boolean;
  onRefreshDefaultRepository?: () => void;
  isRefreshingDefaultRepository?: boolean;
  /** Stable schema phase id (e.g. 'frozen'). Separate from `label` which is a localized string. */
  name?: string;
  label: string;
  minAge?: string;
  searchableSnapshot?: string;
  sizeInBytes?: number;
  testSubjPrefix?: string;
  showActions?: boolean;
  onRemovePhase?: (phaseName: string) => void;
  onEditPhase?: (phaseName: string) => void;
  canManageLifecycle: boolean;
  isRemoveDisabled?: boolean;
  removeDisabledReason?: string;
}

export const LifecyclePhasePopoverContent = (props: LifecyclePhasePopoverContentProps) => {
  const { euiTheme } = useEuiTheme();

  const {
    titleId: popoverTitleId,
    closePopover,
    description,
    docsCount,
    isReadOnly = false,
    showEnterpriseCallout = false,
    onUpgradeEnterprise,
    showDefaultRepositoryCallout = false,
    onCreateDefaultRepository,
    createDefaultRepositoryHref,
    manageRepositoriesUrl,
    hasExistingRepositories,
    onRefreshDefaultRepository,
    isRefreshingDefaultRepository,
    name: nameProp,
    label,
    minAge,
    searchableSnapshot,
    sizeInBytes,
    testSubjPrefix,
    showActions = false,
    onRemovePhase,
    onEditPhase,
    canManageLifecycle,
    isRemoveDisabled = false,
    removeDisabledReason,
    isDelete = false,
  } = props;
  const prefix = testSubjPrefix ? `${testSubjPrefix}-` : '';
  // Use the stable schema id for frozen-specific logic: the label is a localized display string
  // (e.g. "Frozen" in English, translated in other locales) and is unreliable for comparisons.
  const phaseId = nameProp ?? label.toLowerCase();

  const showStoredSize = !isDelete && sizeInBytes !== undefined;
  const showDocumentCount = !isDelete && docsCount !== undefined;
  const showAgeBadge = minAge !== undefined && !isZeroAge(minAge);
  const showSearchableSnapshot =
    !isDelete &&
    ((phaseId === 'cold' && searchableSnapshot !== undefined) ||
      (phaseId === 'frozen' && (searchableSnapshot !== undefined || showDefaultRepositoryCallout)));
  const canShowReadOnlyRow =
    !isDelete && (phaseId === 'hot' || phaseId === 'warm' || phaseId === 'cold');
  const readOnlyValue = isReadOnly
    ? i18n.translate('xpack.streams.streamDetailLifecycle.readOnlyEnabled', {
        defaultMessage: 'Enabled',
      })
    : i18n.translate('xpack.streams.streamDetailLifecycle.readOnlyDisabled', {
        defaultMessage: 'Disabled',
      });

  const removePhaseLabel = i18n.translate(
    'xpack.streams.streamDetailLifecycle.removePhaseButton.ariaLabel',
    {
      defaultMessage: 'Remove {phase} phase',
      values: { phase: label },
    }
  );

  return (
    <>
      <EuiPopoverTitle
        id={popoverTitleId}
        data-test-subj={`${prefix}lifecyclePhase-${label}-popoverTitle`}
        paddingSize="m"
      >
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                {i18n.translate('xpack.streams.streamDetailLifecycle.phasePopoverTitleLabel', {
                  defaultMessage: '{phase} phase',
                  values: { phase: capitalize(label) },
                })}
              </EuiFlexItem>
              {showAgeBadge && (
                <EuiFlexItem grow={false}>
                  <EuiBadge data-test-subj={`${prefix}lifecyclePhase-${label}-ageBadge`}>
                    {minAge}
                  </EuiBadge>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
          {showActions && canManageLifecycle && (onEditPhase || onRemovePhase) && (
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
                {onEditPhase && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      size="s"
                      minWidth={false}
                      aria-label={i18n.translate(
                        'xpack.streams.streamDetailLifecycle.editPhaseButton.ariaLabel',
                        {
                          defaultMessage: 'Edit {phase} phase',
                          values: { phase: label },
                        }
                      )}
                      data-test-subj={`lifecyclePhase-${label}-editButton`}
                      onClick={() => {
                        closePopover();
                        onEditPhase(phaseId);
                      }}
                    >
                      {i18n.translate('xpack.streams.streamDetailLifecycle.editPhaseButtonLabel', {
                        defaultMessage: 'Edit',
                      })}
                    </EuiButton>
                  </EuiFlexItem>
                )}

                {phaseId !== 'hot' && onRemovePhase && (
                  <EuiFlexItem grow={false}>
                    {isRemoveDisabled && removeDisabledReason ? (
                      <EuiToolTip content={removeDisabledReason}>
                        <EuiButtonIcon
                          iconType="trash"
                          size="s"
                          display="base"
                          color="danger"
                          isDisabled
                          aria-label={removePhaseLabel}
                          data-test-subj={`lifecyclePhase-${label}-removeButton`}
                        />
                      </EuiToolTip>
                    ) : (
                      <EuiToolTip content={removePhaseLabel} disableScreenReaderOutput>
                        <EuiButtonIcon
                          iconType="trash"
                          size="s"
                          display="base"
                          color="danger"
                          aria-label={removePhaseLabel}
                          data-test-subj={`lifecyclePhase-${label}-removeButton`}
                          onClick={() => {
                            closePopover();
                            onRemovePhase(phaseId);
                          }}
                        />
                      </EuiToolTip>
                    )}
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiPopoverTitle>
      <div css={{ width: 360 }} data-test-subj={`${prefix}lifecyclePhase-${label}-popoverContent`}>
        <div css={{ padding: euiTheme.size.m }}>
          {!isDelete && phaseId === 'frozen' && showEnterpriseCallout && onUpgradeEnterprise && (
            <>
              <FrozenEnterpriseRequiredCallout
                onUpgradeEnterprise={onUpgradeEnterprise}
                calloutTestSubj={`${prefix}lifecyclePhase-${label}-enterpriseRequiredCallout`}
                upgradeButtonTestSubj={`${prefix}lifecyclePhase-${label}-upgradeEnterpriseButton`}
              />
              <EuiSpacer size="s" />
            </>
          )}
          <EuiText size="s" data-test-subj={`${prefix}lifecyclePhase-${label}-description`}>
            <p>{description}</p>
          </EuiText>
          <EuiSpacer size="s" />
          {(showStoredSize || showDocumentCount || canShowReadOnlyRow) && (
            <EuiFlexGrid columns={2} gutterSize="s">
              {showStoredSize && sizeInBytes !== undefined && (
                <>
                  <EuiFlexItem data-test-subj={`${prefix}lifecyclePhase-${label}-storedSize`}>
                    <EuiText size="s">
                      <strong>
                        {i18n.translate('xpack.streams.streamDetailLifecycle.storedSize', {
                          defaultMessage: 'Storage size',
                        })}
                      </strong>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText
                      size="s"
                      data-test-subj={`${prefix}lifecyclePhase-${label}-storedSizeValue`}
                    >
                      {formatBytes(sizeInBytes)}
                    </EuiText>
                  </EuiFlexItem>
                </>
              )}

              {showDocumentCount && docsCount !== undefined && (
                <>
                  <EuiFlexItem data-test-subj={`${prefix}lifecyclePhase-${label}-docsCount`}>
                    <EuiText size="s">
                      <strong>
                        {i18n.translate('xpack.streams.streamDetailLifecycle.documentCount', {
                          defaultMessage: 'Document count',
                        })}
                      </strong>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText
                      size="s"
                      data-test-subj={`${prefix}lifecyclePhase-${label}-docsCountValue`}
                    >
                      {docsCount.toLocaleString()}
                    </EuiText>
                  </EuiFlexItem>
                </>
              )}

              {canShowReadOnlyRow && (
                <>
                  <EuiFlexItem data-test-subj={`${prefix}lifecyclePhase-${label}-readOnly`}>
                    <EuiText size="s">
                      <strong>
                        {i18n.translate('xpack.streams.streamDetailLifecycle.readOnlyLabel', {
                          defaultMessage: 'Read-only',
                        })}
                      </strong>
                    </EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiText
                      size="s"
                      data-test-subj={`${prefix}lifecyclePhase-${label}-readOnlyValue`}
                    >
                      {readOnlyValue}
                    </EuiText>
                  </EuiFlexItem>
                </>
              )}
            </EuiFlexGrid>
          )}
        </div>

        {showSearchableSnapshot && (
          <EuiPopoverFooter
            data-test-subj={`${prefix}lifecyclePhase-${label}-searchableSnapshot`}
            paddingSize="m"
          >
            <EuiText size="xs" color="subdued">
              <strong>
                {i18n.translate(
                  'xpack.streams.streamDetailLifecycle.searchableSnapshot.description',
                  {
                    defaultMessage: 'Searchable snapshot',
                  }
                )}
              </strong>
            </EuiText>
            <EuiSpacer size="s" />

            {phaseId === 'frozen' && showDefaultRepositoryCallout ? (
              <FrozenDefaultRepositoryRequiredCallout
                onCreateDefaultRepository={onCreateDefaultRepository}
                createDefaultRepositoryHref={createDefaultRepositoryHref}
                manageRepositoriesUrl={manageRepositoriesUrl}
                hasExistingRepositories={hasExistingRepositories}
                onRefresh={onRefreshDefaultRepository}
                isRefreshing={isRefreshingDefaultRepository}
                calloutTestSubj={`${prefix}lifecyclePhase-${label}-defaultRepositoryRequiredCallout`}
                createButtonTestSubj={`${prefix}lifecyclePhase-${label}-createDefaultRepositoryButton`}
                manageRepositoriesButtonTestSubj={`${prefix}lifecyclePhase-${label}-manageRepositoriesButton`}
                refreshButtonTestSubj={`${prefix}lifecyclePhase-${label}-refreshDefaultRepositoryButton`}
              />
            ) : (
              <EuiFlexGrid columns={2} gutterSize="s">
                <EuiFlexItem>
                  <EuiText size="s">
                    <strong>
                      {i18n.translate(
                        'xpack.streams.streamDetailLifecycle.searchableSnapshot.snapshotRepository',
                        {
                          defaultMessage: 'Repository',
                        }
                      )}
                    </strong>
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiText
                    size="s"
                    data-test-subj={`${prefix}lifecyclePhase-${label}-snapshotRepository`}
                  >
                    {searchableSnapshot}
                  </EuiText>
                </EuiFlexItem>
              </EuiFlexGrid>
            )}
          </EuiPopoverFooter>
        )}
      </div>
    </>
  );
};
