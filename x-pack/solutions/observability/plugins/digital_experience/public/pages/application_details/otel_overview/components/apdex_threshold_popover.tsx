/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiPopover,
  EuiSpacer,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { i18n } from '@kbn/i18n';
import type { ApdexThreshold } from '../../../../../common/apdex';
import {
  MAX_APDEX_THRESHOLD_MS,
  MIN_APDEX_THRESHOLD_MS,
  isValidApdexThresholdMs,
} from '../../../../../common/apdex';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useApiClient } from '../../../../hooks/use_api_client';

const MS_PER_SECOND = 1000;
const MIN_SECONDS = MIN_APDEX_THRESHOLD_MS / MS_PER_SECOND;
const MAX_SECONDS = MAX_APDEX_THRESHOLD_MS / MS_PER_SECOND;

const EDIT_LABEL = i18n.translate('xpack.digitalExperience.apdexThreshold.editLabel', {
  defaultMessage: 'Edit the Apdex target (T)',
});

const toSeconds = (thresholdMs: number) => String(thresholdMs / MS_PER_SECOND);

/** The field's seconds as whole milliseconds, or `undefined` when empty or out of bounds. */
const toThresholdMs = (seconds: string): number | undefined => {
  if (seconds.trim() === '') {
    return undefined;
  }
  const thresholdMs = Math.round(Number(seconds) * MS_PER_SECOND);
  return isValidApdexThresholdMs(thresholdMs) ? thresholdMs : undefined;
};

/** An edit button with a popover to set the application's Apdex target T, or reset it to the default. */
export function ApdexThresholdPopover({
  serviceName,
  threshold,
  onSaved,
}: {
  serviceName: string;
  threshold: ApdexThreshold;
  onSaved: () => void;
}) {
  const apiClient = useApiClient();
  const [isOpen, setIsOpen] = useState(false);
  const [seconds, setSeconds] = useState(toSeconds(threshold.thresholdMs));
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const thresholdMs = toThresholdMs(seconds);
  const isInvalid = thresholdMs === undefined;

  const open = () => {
    setSeconds(toSeconds(threshold.thresholdMs));
    setSaveError(undefined);
    setIsOpen(true);
  };

  const save = async (value: number | null) => {
    setIsSaving(true);
    setSaveError(undefined);
    try {
      await apiClient.fetch(
        'PUT /internal/digital_experience/applications/{serviceName}/apdex_threshold',
        { params: { path: { serviceName }, body: { thresholdMs: value } } }
      );
      setIsOpen(false);
      onSaved();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <EuiPopover
      aria-label={EDIT_LABEL}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downCenter"
      panelPaddingSize="m"
      button={
        <EuiToolTip content={EDIT_LABEL} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="pencil"
            size="xs"
            color="text"
            aria-label={EDIT_LABEL}
            data-test-subj="digitalExperienceOverviewApdexEdit"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.EDIT_APDEX_THRESHOLD,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.APDEX_THRESHOLD_EDIT,
            })}
            onClick={() => (isOpen ? setIsOpen(false) : open())}
          />
        </EuiToolTip>
      }
    >
      <div css={{ width: 260 }} data-test-subj="digitalExperienceApdexThresholdPopover">
        <EuiFormRow
          label={i18n.translate('xpack.digitalExperience.apdexThreshold.fieldLabel', {
            defaultMessage: 'Target T (seconds)',
          })}
          helpText={i18n.translate('xpack.digitalExperience.apdexThreshold.help', {
            defaultMessage: 'Between {min} and {max} seconds.',
            values: { min: MIN_SECONDS, max: MAX_SECONDS },
          })}
          isInvalid={isInvalid}
          error={
            isInvalid
              ? i18n.translate('xpack.digitalExperience.apdexThreshold.invalid', {
                  defaultMessage: 'Enter a value between {min} and {max} seconds.',
                  values: { min: MIN_SECONDS, max: MAX_SECONDS },
                })
              : undefined
          }
        >
          <EuiFieldNumber
            compressed
            step="any"
            min={MIN_SECONDS}
            max={MAX_SECONDS}
            value={seconds}
            isInvalid={isInvalid}
            onChange={(event) => setSeconds(event.target.value)}
            data-test-subj="digitalExperienceApdexThresholdInput"
          />
        </EuiFormRow>
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="digitalExperienceApdexThresholdRatingNote"
        >
          <p>
            {i18n.translate('xpack.digitalExperience.apdexThreshold.sessionRatingNote', {
              defaultMessage:
                "T also rates this application's sessions, past ones included: a page load time (p75) above T makes a session tolerating, above 4T frustrated.",
            })}
          </p>
        </EuiText>
        <EuiSpacer size="s" />
        {saveError && (
          <KbnDangerCallout
            announceOnMount
            size="s"
            title={saveError}
            data-test-subj="digitalExperienceApdexThresholdError"
          />
        )}
        {saveError && <EuiSpacer size="s" />}
        <EuiFlexGroup gutterSize="s" responsive={false} justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              disabled={isSaving || threshold.isDefault}
              onClick={() => save(null)}
              data-test-subj="digitalExperienceApdexThresholdReset"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RESET_APDEX_THRESHOLD,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.APDEX_THRESHOLD_RESET,
              })}
            >
              {i18n.translate('xpack.digitalExperience.apdexThreshold.reset', {
                defaultMessage: 'Reset to default',
              })}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              isLoading={isSaving}
              disabled={isInvalid}
              onClick={() => thresholdMs !== undefined && save(thresholdMs)}
              data-test-subj="digitalExperienceApdexThresholdSave"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_APDEX_THRESHOLD,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.APDEX_THRESHOLD_SAVE,
              })}
            >
              {i18n.translate('xpack.digitalExperience.apdexThreshold.save', {
                defaultMessage: 'Save',
              })}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    </EuiPopover>
  );
}
