/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useState, useEffect, useLayoutEffect } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiCheckbox,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiHorizontalRule,
  EuiLink,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { gapReasonType } from '@kbn/alerting-plugin/common';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useAppToasts } from '../../../../common/hooks/use_app_toasts';
import { useKibana } from '../../../../common/lib/kibana';
import { useIsExperimentalFeatureEnabled } from '../../../../common/hooks/use_experimental_features';
import { EXCLUDED_GAP_REASONS_KEY } from '../../../../../common/constants';
import type { GapReason } from '../../../../../common/api/detection_engine/rule_gaps';
import { GapReasonEnum } from '../../../../../common/api/detection_engine/rule_gaps';
import {
  usePatchGapAutoFillScheduler,
  useUpsertGapAutoFillScheduler,
} from '../../api/hooks/use_gap_auto_fill_scheduler';
import * as i18n from '../../translations';
import { useGapAutoFillSchedulerContext } from '../../context/gap_auto_fill_scheduler_context';
import { RuleAiSearchSettings } from '../../../rule_management_ui/components/rule_ai_search_settings/rule_ai_search_settings';
import { useRuleAiSearchSetting } from '../../../rule_management_ui/components/rule_ai_search_settings/use_rule_ai_search_setting';
import { GapAutoFillLogsFlyout } from '../gap_auto_fill_logs';

export interface RuleSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  canConfigureAiSearch?: boolean;
}

const isGapReason = (reason: string): reason is GapReason =>
  (Object.values(GapReasonEnum) as string[]).includes(reason);

/**
 * This modal only edits the `rule_disabled` exclusion. Every other stored reason, such as
 * `rule_did_not_run` configured through the API or advanced settings, is carried over as is.
 */
const isNotFoundError = (error: unknown): boolean =>
  isHttpFetchError(error) && error.response?.status === 404;

const buildExcludedReasons = <T extends string>(
  current: readonly T[] | undefined,
  includeDisabledGaps: boolean
): Array<T | typeof gapReasonType.RULE_DISABLED> => {
  const otherReasons = Array.from(
    new Set((current ?? []).filter((reason) => reason !== gapReasonType.RULE_DISABLED))
  );
  return includeDisabledGaps ? otherReasons : [...otherReasons, gapReasonType.RULE_DISABLED];
};

export const RuleSettingsModal: React.FC<RuleSettingsModalProps> = ({
  isOpen,
  onClose,
  canConfigureAiSearch,
}) => {
  const {
    canEditGapAutoFill,
    canAccessGapAutoFill,
    scheduler: gapAutoFillScheduler,
    isSchedulerLoading: isLoadingGapAutoFillScheduler,
    isSchedulerFetching,
    refetchScheduler,
    schedulerSettleCount,
    hasSchedulerFetchError,
  } = useGapAutoFillSchedulerContext();

  const { services } = useKibana();
  const gapReasonDetectionEnabled = useIsExperimentalFeatureEnabled('gapReasonDetectionEnabled');
  const canSaveAdvancedSettings = services.application.capabilities.advancedSettings?.save === true;

  const [isModalOpen, setIsModalOpen] = useState<boolean>(isOpen);
  const upsertMutation = useUpsertGapAutoFillScheduler();
  const patchMutation = usePatchGapAutoFillScheduler();
  const { addSuccess, addError } = useAppToasts();

  const [enabled, setEnabled] = useState<boolean>(false);
  const [includeDisabledGaps, setIncludeDisabledGaps] = useState<boolean>(false);
  const [isLogsFlyoutOpen, setIsLogsFlyoutOpen] = useState<boolean>(false);

  // The scheduler query never refetches on its own (no interval, no refetch on focus), so a
  // scheduler deleted or changed through the API since the page loaded would be saved over.
  // Until the query has settled again after the open, the state shown is from before it: the
  // settle count captured at mount must have grown.
  const [settleCountAtOpen] = useState(schedulerSettleCount);
  const [hasRequestedRefetch, setHasRequestedRefetch] = useState(false);
  useEffect(() => {
    if (isOpen && canAccessGapAutoFill) {
      refetchScheduler();
      setHasRequestedRefetch(true);
    }
  }, [isOpen, canAccessGapAutoFill, refetchScheduler]);
  const isSchedulerStale =
    canAccessGapAutoFill && (!hasRequestedRefetch || schedulerSettleCount === settleCountAtOpen);

  // A layout effect so that no render after a refetch shows (or saves) the previous state
  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    // No scheduler (never created, or deleted through the API since the modal last showed one)
    // means the switch is off; keeping a stale "on" would recreate it on an unchanged Save
    setEnabled(gapAutoFillScheduler?.enabled ?? false);

    // The scheduler's own exclusions win over the advanced setting: the two can differ once the
    // scheduler is written through the API, and a Save must not overwrite what the API set
    const excludedReasons =
      gapAutoFillScheduler?.excludedReasons ??
      services.uiSettings.get<string[]>(EXCLUDED_GAP_REASONS_KEY);
    setIncludeDisabledGaps(!excludedReasons.includes(gapReasonType.RULE_DISABLED));
  }, [isOpen, gapAutoFillScheduler, services.uiSettings]);

  // Covers the advanced setting write too, which is not a mutation, so a second click while a
  // save is in flight cannot save (and toast) again
  const [isSubmitting, setIsSubmitting] = useState(false);
  const aiSearch = useRuleAiSearchSetting({
    isShown: canConfigureAiSearch === true,
    isSavingOtherSettings: isSubmitting || upsertMutation.isLoading || patchMutation.isLoading,
  });
  const { isSaving } = aiSearch;

  // While the refetch on open has not settled the switch shows the previous state, so neither
  // it nor Save may act on it
  const isSchedulerUnsettled =
    isLoadingGapAutoFillScheduler || isSchedulerFetching || isSchedulerStale;
  const isSchedulerStateUnknown = isSchedulerUnsettled || hasSchedulerFetchError;
  const isFormElementDisabled =
    isSaving || (canAccessGapAutoFill && (isSchedulerStateUnknown || !canEditGapAutoFill));
  const canSaveAutoFill = canAccessGapAutoFill && canEditGapAutoFill && !isSchedulerStateUnknown;
  const canSaveGapScope = gapReasonDetectionEnabled && canSaveAdvancedSettings;
  // Nothing may be saved while the scheduler is being fetched: the switch may still show the
  // state from before an API change
  const isSaveDisabled =
    isSaving ||
    (canAccessGapAutoFill && isSchedulerUnsettled) ||
    (!canSaveAutoFill && !canSaveGapScope && !aiSearch.isShown);

  const onSave = async () => {
    setIsSubmitting(true);
    try {
      // Only write the scheduler when its current state is known: after a failed fetch a
      // create would silently replace an existing scheduler with defaults.
      if (canSaveAutoFill) {
        // With no scheduler and the switch off there is nothing to write
        if (gapAutoFillScheduler || enabled) {
          const excludedReasons = buildExcludedReasons(
            gapAutoFillScheduler?.excludedReasons.filter(isGapReason) ?? [],
            includeDisabledGaps
          );
          try {
            // PATCH changes only the settings the modal edits and keeps the rest, even on a
            // scheduler created through the API since the modal last fetched (a PUT would
            // replace that scheduler's settings with the defaults)
            await patchMutation.mutateAsync({ enabled, excluded_reasons: excludedReasons });
          } catch (err) {
            if (!isNotFoundError(err)) {
              throw err;
            }
            // No scheduler exists (or it was deleted since it was fetched): create it when the
            // wanted state is enabled; the server fills in the Security Solution defaults
            if (enabled) {
              await upsertMutation.mutateAsync({ enabled, excluded_reasons: excludedReasons });
            }
          }
        }
      }

      if (canSaveAdvancedSettings) {
        await services.uiSettings?.set(
          EXCLUDED_GAP_REASONS_KEY,
          buildExcludedReasons(
            services.uiSettings.get<string[]>(EXCLUDED_GAP_REASONS_KEY),
            includeDisabledGaps
          )
        );
      }

      await aiSearch.save();

      addSuccess({
        title: i18n.RULE_SETTINGS_TOAST_TITLE,
        text: i18n.RULE_SETTINGS_TOAST_TEXT,
      });
      onClose();
    } catch (err) {
      addError(err, { title: i18n.RULE_SETTINGS_TOAST_TITLE });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!canAccessGapAutoFill && !gapReasonDetectionEnabled && !aiSearch.isShown) return null;

  return (
    <div>
      {isModalOpen && (
        <EuiModal
          style={{ width: 600 }}
          onClose={() => {
            // Closing while a save is in flight would hide its outcome
            if (!isSaving) {
              onClose();
            }
          }}
          aria-labelledby={i18n.RULE_SETTINGS_TITLE}
          data-test-subj="rule-settings-modal"
        >
          <EuiModalHeader>
            <EuiModalHeaderTitle>{i18n.RULE_SETTINGS_TITLE}</EuiModalHeaderTitle>
          </EuiModalHeader>
          <EuiModalBody>
            <EuiHorizontalRule margin="none" />

            {gapReasonDetectionEnabled && (
              <>
                <EuiSpacer size="m" />
                <EuiTitle size="xxs">
                  <h3>{i18n.GAP_DETECTION_SCOPE_HEADER}</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                <EuiText size="s" color="subdued">
                  <p>
                    {canAccessGapAutoFill
                      ? i18n.GAP_DETECTION_SCOPE_DESCRIPTION_WITH_AUTO_FILL
                      : i18n.GAP_DETECTION_SCOPE_DESCRIPTION_WITHOUT_AUTO_FILL}
                  </p>
                </EuiText>
                <EuiSpacer size="m" />
                <EuiFormRow>
                  <EuiCheckbox
                    id="include-disabled-gaps-checkbox"
                    data-test-subj="include-disabled-gaps-checkbox"
                    label={i18n.GAP_DETECTION_SCOPE_INCLUDE_DISABLED_LABEL}
                    checked={includeDisabledGaps}
                    onChange={(e) => setIncludeDisabledGaps(e.target.checked)}
                    // Until the refetch on open settles, applying its result would discard an edit
                    disabled={
                      isSaving ||
                      !canSaveAdvancedSettings ||
                      (canAccessGapAutoFill && isSchedulerUnsettled)
                    }
                  />
                </EuiFormRow>
                <EuiSpacer size="l" />
              </>
            )}

            {canAccessGapAutoFill && (
              <>
                <EuiTitle size="xxs">
                  <h3>{i18n.GAP_AUTO_FILL_HEADER}</h3>
                </EuiTitle>
                <EuiSpacer size="s" />
                {/* An error from before the open is not shown until the refetch confirms it */}
                {hasSchedulerFetchError && !isSchedulerStale && (
                  <>
                    <EuiCallOut
                      announceOnMount
                      size="s"
                      color="warning"
                      title={i18n.GAP_AUTO_FILL_UNAVAILABLE_TITLE}
                      data-test-subj="rule-settings-scheduler-unavailable"
                    >
                      {canEditGapAutoFill ? (
                        <p>{i18n.GAP_AUTO_FILL_UNAVAILABLE_DESCRIPTION}</p>
                      ) : canSaveGapScope ? (
                        <p>{i18n.GAP_AUTO_FILL_UNAVAILABLE_DESCRIPTION_READ_ONLY}</p>
                      ) : null}
                    </EuiCallOut>
                    <EuiSpacer size="s" />
                  </>
                )}
                <EuiFormRow>
                  <EuiSwitch
                    data-test-subj="rule-settings-enable-switch"
                    label={i18n.GAP_AUTO_FILL_TOGGLE_LABEL}
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    disabled={isFormElementDisabled}
                  />
                </EuiFormRow>
                <EuiSpacer size="m" />
                <EuiText size="s" color="subdued">
                  <p>
                    <FormattedMessage
                      id="xpack.securitySolution.detectionEngine.ruleSettings.autoGapFillSchedulerDescriptionDetail"
                      defaultMessage="The Auto gap fill setting lets you specify whether you want to automatically fill execution gaps that are detected for rules. You can track the status and history of gap fill jobs from the {logsLink}."
                      values={{
                        logsLink: (
                          <EuiLink
                            onClick={() => {
                              // Leaving for the logs during a save would hide its outcome
                              if (isSaving) {
                                return;
                              }
                              setIsLogsFlyoutOpen(true);
                              setIsModalOpen(false);
                            }}
                            data-test-subj="gap-fill-scheduler-logs-link"
                          >
                            <FormattedMessage
                              id="xpack.securitySolution.detectionEngine.ruleSettings.autoGapFillSchedulerLogsLinkText"
                              defaultMessage="Gap fill scheduler"
                            />
                          </EuiLink>
                        ),
                      }}
                    />
                  </p>
                </EuiText>
                <EuiSpacer size="m" />
              </>
            )}

            <RuleAiSearchSettings {...aiSearch.settingsProps} />
          </EuiModalBody>
          <EuiModalFooter>
            <EuiButtonEmpty
              onClick={onClose}
              isDisabled={isSaving}
              data-test-subj="rule-settings-cancel"
            >
              {i18n.RULE_SETTINGS_MODAL_CANCEL}
            </EuiButtonEmpty>
            <EuiButton
              onClick={onSave}
              fill
              isLoading={isSaving}
              isDisabled={isSaveDisabled}
              data-test-subj="rule-settings-save"
            >
              {i18n.RULE_SETTINGS_MODAL_SAVE}
            </EuiButton>
          </EuiModalFooter>
        </EuiModal>
      )}
      <GapAutoFillLogsFlyout isOpen={isLogsFlyoutOpen} onClose={() => onClose()} />
    </div>
  );
};
