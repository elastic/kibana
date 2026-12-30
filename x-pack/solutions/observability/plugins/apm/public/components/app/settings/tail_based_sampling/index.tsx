/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import {
  EuiBottomBar,
  EuiButton,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { TailSamplingPolicy, TailSamplingResponse } from '@kbn/apm-api-shared';
import { APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY } from '../../../../../common/apm_feature_flags';
import { useApmPluginContext } from '../../../../context/apm_plugin/use_apm_plugin_context';
import { FETCH_STATUS, useFetcher } from '../../../../hooks/use_fetcher';
import { callApmApi } from '../../../../services/rest/create_call_apm_api';
import { TailBasedSamplingEmptyState } from './empty_state';
import { EnableSamplingModal } from './enable_sampling_modal';
import { DeleteLastPolicyModal } from './delete_last_policy_modal';
import { PolicyList } from './policy_list';
import { getRecommendedPolicies } from './recommended_policies';
import { notifySaveResult } from './notify_save_result';
import { SamplingSwitch } from './sampling_switch';
import { SavedStatus, StatusBadge } from './summary';

export function TailBasedSamplingSettings() {
  const { core } = useApmPluginContext();
  const { toasts } = core.notifications;
  const canSave = !!core.application.capabilities.apm?.['settings:save'];
  const managedTailBasedSamplingEnabled = core.featureFlags.useBooleanValue(
    APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY,
    false
  );

  const { data, status, refetch } = useFetcher(
    (callApi) => {
      if (!managedTailBasedSamplingEnabled) {
        return;
      }
      return callApi('GET /internal/tail_sampling');
    },
    [managedTailBasedSamplingEnabled],
    { preservePreviousData: false }
  );

  // The latest known saved state: the fetched one, replaced by the response of a save or the switch.
  const [current, setCurrent] = useState<TailSamplingResponse | undefined>();
  useEffect(() => {
    setCurrent(data);
  }, [data]);

  // Unsaved edits. Undefined while the page shows the saved policies.
  const [draft, setDraft] = useState<TailSamplingPolicy[] | undefined>();
  const [isApplying, setIsApplying] = useState(false);
  const [isEnableModalVisible, setIsEnableModalVisible] = useState(false);
  // The policy waiting for delete confirmation, by its position in the list.
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | undefined>();
  const [isClearing, setIsClearing] = useState(false);

  if (!managedTailBasedSamplingEnabled) {
    return null;
  }

  const savedPolicies = current?.saved ? current.config.policies : [];
  const policies = draft ?? savedPolicies;
  const hasUnsavedChanges = draft !== undefined;

  // Saving always turns sampling on, so saved policies can't be edited while sampling is off.
  const readOnlyReason =
    current?.saved && !current.enabled
      ? i18n.translate('xpack.apm.tailBasedSampling.readOnlyWhileOff', {
          defaultMessage: 'Turn on sampling to edit policies.',
        })
      : undefined;

  const onApplyClick = () => {
    // On the first save, ask first, because applying turns sampling on.
    if (!current?.saved) {
      setIsEnableModalVisible(true);
      return;
    }
    applyChanges();
  };

  const applyChanges = async () => {
    if (!current || !draft) {
      return;
    }
    setIsApplying(true);
    try {
      const response = await callApmApi('PUT /internal/tail_sampling', {
        signal: null,
        params: {
          body: {
            processor: current.processor,
            config: { policies: draft },
            ...(current.version ? { version: current.version } : {}),
          },
        },
      });
      setCurrent(response);
      setDraft(undefined);
      notifySaveResult({
        toasts,
        policyState: response.policyState,
        successMessage: i18n.translate('xpack.apm.tailBasedSampling.apply.succeeded', {
          defaultMessage: 'Sampling policies saved.',
        }),
        failedMessage: i18n.translate('xpack.apm.tailBasedSampling.apply.notApplied', {
          defaultMessage:
            'The previous policies may still be in use. Try applying your changes again in a moment.',
        }),
      });
    } catch (error) {
      if (error.body?.statusCode === 409) {
        // The draft is a full copy of the policy list. Applying it on top of the newer save
        // would overwrite the other change without showing it, so drop it and show the newer one.
        setDraft(undefined);
        toasts.addWarning(
          i18n.translate('xpack.apm.tailBasedSampling.apply.conflict', {
            defaultMessage:
              'The settings were changed by someone else. They have been reloaded and your changes were not saved. Check the policies and make your changes again.',
          })
        );
        refetch();
      } else {
        toasts.addDanger({
          title: i18n.translate('xpack.apm.tailBasedSampling.apply.failed', {
            defaultMessage: 'Could not save the sampling policies',
          }),
          text: error.body?.message || error.message,
        });
      }
    } finally {
      setIsApplying(false);
      setIsEnableModalVisible(false);
    }
  };

  // Deleting the last policy of a saved config can't be a draft, because an enabled config
  // needs at least one policy. It turns sampling off and removes the config right away, so it
  // is the only delete that asks first.
  const isLastSavedPolicy = policies.length === 1 && !!current?.saved;

  const deletePolicy = (index: number) => {
    if (isLastSavedPolicy) {
      setPendingDeleteIndex(index);
      return;
    }
    const remaining = policies.filter((_, i) => i !== index);
    // With nothing saved yet, deleting every policy goes back to the empty state.
    setDraft(remaining.length > 0 ? remaining : undefined);
  };

  const clearConfig = async () => {
    if (!current) {
      return;
    }
    setIsClearing(true);
    try {
      const response = await callApmApi('DELETE /internal/tail_sampling', {
        signal: null,
        params: { query: current.version ? { version: current.version } : {} },
      });
      setCurrent(response);
      setDraft(undefined);
      if (response.saved && response.enabled && response.policyState === 'failed') {
        // Someone saved new policies while this delete ran, but applying them again failed, so
        // it isn't known whether sampling runs with them.
        toasts.addWarning({
          title: i18n.translate('xpack.apm.tailBasedSampling.clear.newerSaveNotAppliedTitle', {
            defaultMessage: 'Someone saved new policies while you were deleting',
          }),
          text: i18n.translate('xpack.apm.tailBasedSampling.clear.newerSaveNotApplied', {
            defaultMessage:
              'Their policies were kept but could not be applied, so sampling may not be running with them.',
          }),
        });
      } else if (response.saved && response.enabled) {
        // Someone saved new policies while this delete ran. Their save wins and sampling stays on.
        toasts.addWarning(
          i18n.translate('xpack.apm.tailBasedSampling.clear.newerSave', {
            defaultMessage:
              'Someone saved new policies while you were deleting. Sampling is still on with their policies.',
          })
        );
      } else if (response.saved) {
        // Sampling could not be turned off, so the policies were kept.
        toasts.addWarning({
          title: i18n.translate('xpack.apm.tailBasedSampling.clear.notAppliedTitle', {
            defaultMessage: 'The policy could not be deleted',
          }),
          text: i18n.translate('xpack.apm.tailBasedSampling.clear.notApplied', {
            defaultMessage:
              'Sampling could not be turned off and may still be running. Your policies were kept, so nothing is lost.',
          }),
        });
      } else {
        toasts.addSuccess(
          i18n.translate('xpack.apm.tailBasedSampling.clear.succeeded', {
            defaultMessage:
              'All policies deleted. Tail-based sampling is off and all traces are kept.',
          })
        );
      }
    } catch (error) {
      if (error.body?.statusCode === 409) {
        setDraft(undefined);
        toasts.addWarning(
          i18n.translate('xpack.apm.tailBasedSampling.clear.conflict', {
            defaultMessage:
              'The settings were changed by someone else. They have been reloaded and nothing was deleted. Check the policies and try again.',
          })
        );
        refetch();
      } else {
        toasts.addDanger({
          title: i18n.translate('xpack.apm.tailBasedSampling.clear.failed', {
            defaultMessage: 'Could not delete the last policy',
          }),
          text: error.body?.message || error.message,
        });
      }
    } finally {
      setIsClearing(false);
      setPendingDeleteIndex(undefined);
    }
  };

  return (
    <>
      <EuiSpacer size="m" />
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="m">
            <h2>
              {i18n.translate('xpack.apm.tailBasedSampling.pageTitle', {
                defaultMessage: 'Tail-based sampling',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        {current && (
          <EuiFlexItem grow={false}>
            <StatusBadge enabled={current.enabled} editing={hasUnsavedChanges} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>

      {status === FETCH_STATUS.FAILURE ? (
        <>
          <EuiSpacer size="l" />
          <EuiCallOut
            announceOnMount
            data-test-subj="apmTailBasedSamplingLoadError"
            color="danger"
            iconType="error"
            title={i18n.translate('xpack.apm.tailBasedSampling.loadErrorTitle', {
              defaultMessage: 'Could not load the tail-based sampling settings',
            })}
          />
        </>
      ) : !current ? (
        <>
          <EuiSpacer size="l" />
          <EuiLoadingSpinner size="l" data-test-subj="apmTailBasedSamplingLoading" />
        </>
      ) : (
        <>
          <EuiSpacer size="l" />
          <SamplingSwitch
            data={current}
            hasUnsavedChanges={hasUnsavedChanges}
            onChange={setCurrent}
            onConflict={refetch}
          />
          {current.saved && (
            <>
              <EuiSpacer size="s" />
              <SavedStatus data={current} />
            </>
          )}
          <EuiSpacer size="l" />
          <EuiTitle size="s">
            <h3 data-test-subj="apmTailBasedSamplingPoliciesTitle">
              {i18n.translate('xpack.apm.tailBasedSampling.policiesTitle', {
                defaultMessage: 'Sampling policies ({count})',
                values: { count: policies.length },
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="m" />
          {policies.length === 0 && !hasUnsavedChanges ? (
            <TailBasedSamplingEmptyState
              onUseRecommended={() => setDraft(getRecommendedPolicies())}
              // TODO: open the policy flyout.
              onAddCustomPolicy={() => {}}
            />
          ) : (
            <PolicyList
              policies={policies}
              readOnlyReason={readOnlyReason}
              isSaving={isApplying || isClearing}
              onDelete={deletePolicy}
              // TODO: open the policy flyout.
              onAddCustomPolicy={() => {}}
            />
          )}
        </>
      )}

      {hasUnsavedChanges && (
        <EuiBottomBar paddingSize="s" data-test-subj="apmTailBasedSamplingBottomBar">
          <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                {i18n.translate('xpack.apm.tailBasedSampling.bottomBar.unsaved', {
                  defaultMessage: 'You have unsaved changes.',
                })}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFlexGroup gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    data-test-subj="apmTailBasedSamplingCancelButton"
                    color="text"
                    isDisabled={isApplying}
                    onClick={() => setDraft(undefined)}
                  >
                    {i18n.translate('xpack.apm.tailBasedSampling.bottomBar.cancel', {
                      defaultMessage: 'Cancel',
                    })}
                  </EuiButton>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    data-test-subj="apmTailBasedSamplingApplyButton"
                    fill
                    isLoading={isApplying}
                    isDisabled={!canSave || policies.length === 0}
                    onClick={onApplyClick}
                  >
                    {i18n.translate('xpack.apm.tailBasedSampling.bottomBar.apply', {
                      defaultMessage: 'Apply changes',
                    })}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiBottomBar>
      )}

      {pendingDeleteIndex !== undefined && policies[pendingDeleteIndex] && (
        <DeleteLastPolicyModal
          policyName={policies[pendingDeleteIndex].name}
          isLoading={isClearing}
          onCancel={() => setPendingDeleteIndex(undefined)}
          onConfirm={clearConfig}
        />
      )}

      {isEnableModalVisible && (
        <EnableSamplingModal
          isLoading={isApplying}
          onCancel={() => setIsEnableModalVisible(false)}
          onConfirm={applyChanges}
        />
      )}
    </>
  );
}
