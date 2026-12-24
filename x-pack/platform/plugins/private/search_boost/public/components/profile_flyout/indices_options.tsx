/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiCheckableCard,
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { Control } from 'react-hook-form';
import { useController } from 'react-hook-form';

import type {
  IndicesFieldDefaults,
  IndicesProfileField,
  ProfileFieldAccess,
} from '../../../common/profile_restrictions';
import { isFieldShown } from '../../../common/profile_restrictions';
import type { BoostProfile } from '../../../common/types';
import { CardLabel } from './form_layout';
import type { ProfileFormValues } from './profile_form_values';
import {
  ONE_EXTRA_COPY_DESCRIPTION,
  ONE_EXTRA_COPY_LABEL,
  PINNED_DESCRIPTION,
  PINNED_LABEL,
  PINNED_NEEDS_PREWARM_TOOLTIP,
  PREWARM_DESCRIPTION,
  PREWARM_LABEL,
} from './translations';

/** The fields this section holds, in the order it shows them. */
const INDICES_OPTION_FIELDS = [
  'availability',
  'prewarm',
  'pinned',
] as const satisfies readonly IndicesProfileField[];

export type IndicesOptionField = (typeof INDICES_OPTION_FIELDS)[number];

/** Whether the section has an option to show. */
export const hasShownIndicesOptions = (fieldAccess: ProfileFieldAccess['indices']): boolean =>
  INDICES_OPTION_FIELDS.some((field) => isFieldShown(fieldAccess[field]));

/**
 * The read-only options an edit resets to the default: saving can't send them, and Elasticsearch
 * applies its default to what a profile leaves out.
 */
export const getResetIndicesOptions = (
  profile: BoostProfile,
  fieldAccess: ProfileFieldAccess['indices'],
  defaults: IndicesFieldDefaults
): IndicesOptionField[] =>
  profile.type === 'indices'
    ? INDICES_OPTION_FIELDS.filter(
        (field) =>
          fieldAccess[field] === 'read_only' &&
          profile[field] !== undefined &&
          profile[field] !== defaults[field]
      )
    : [];

/**
 * A profile to copy, without the read-only options: saving the copy can't send them, so it gets
 * the defaults instead.
 */
export const withoutReadOnlyIndicesOptions = (
  profile: BoostProfile,
  fieldAccess: ProfileFieldAccess['indices']
): BoostProfile => {
  if (profile.type !== 'indices') {
    return profile;
  }
  const { availability, prewarm, pinned, ...rest } = profile;
  const isCopied = (field: IndicesOptionField) => fieldAccess[field] !== 'read_only';
  return {
    ...rest,
    availability: isCopied('availability') ? availability : undefined,
    prewarm: isCopied('prewarm') ? prewarm : undefined,
    pinned: isCopied('pinned') ? pinned : undefined,
  };
};

export interface IndicesOptionsProps {
  control: Control<ProfileFormValues>;
  isDisabled: boolean;
  /** A read-only option shows disabled and a private one is hidden. */
  fieldAccess: ProfileFieldAccess['indices'];
}

export const IndicesOptions = ({ control, isDisabled, fieldAccess }: IndicesOptionsProps) => {
  const idPrefix = useGeneratedHtmlId({ prefix: 'searchBoostProfileFlyoutOption' });
  const { field: oneExtraCopyField } = useController({ control, name: 'indices.oneExtraCopy' });
  const { field: prewarmField } = useController({ control, name: 'indices.prewarm' });
  const { field: pinnedField } = useController({ control, name: 'indices.pinned' });
  const canPin = prewarmField.value;
  const pinnedDescriptionId = `${idPrefix}-pinnedDescription`;
  const pinnedReasonId = `${idPrefix}-pinnedReason`;

  const pinnedCheckbox = (
    <EuiCheckbox
      id={`${idPrefix}-pinned`}
      label={
        <>
          {PINNED_LABEL}
          <EuiText id={pinnedDescriptionId} size="xs" color="subdued">
            {PINNED_DESCRIPTION}
          </EuiText>
        </>
      }
      checked={pinnedField.value}
      disabled={isDisabled || !canPin || fieldAccess.pinned === 'read_only'}
      aria-hidden={!canPin || undefined}
      onChange={(event) => pinnedField.onChange(event.target.checked)}
      data-test-subj="searchBoostProfileFlyoutPinned"
    />
  );

  const pinnedControl = canPin ? (
    pinnedCheckbox
  ) : (
    <EuiToolTip
      content={PINNED_NEEDS_PREWARM_TOOLTIP}
      // The tooltip only links its text while it's shown, which is too late for screen
      // readers announcing the focused wrapper, so the wrapper links the hidden copy below.
      disableScreenReaderOutput
      anchorProps={{ 'data-test-subj': 'searchBoostProfileFlyoutPinnedTip' }}
    >
      {/* A disabled checkbox can't take focus, so this wrapper stands in for it, for
       keyboard and screen reader users, while the checkbox inside only shows its disabled
       look. */}
      <div
        tabIndex={0}
        role="checkbox"
        aria-checked={pinnedField.value}
        aria-disabled={true}
        aria-label={PINNED_LABEL}
        aria-describedby={`${pinnedDescriptionId} ${pinnedReasonId}`}
        data-test-subj="searchBoostProfileFlyoutPinnedTrigger"
      >
        {pinnedCheckbox}
        <span id={pinnedReasonId} hidden>
          {PINNED_NEEDS_PREWARM_TOOLTIP}
        </span>
      </div>
    </EuiToolTip>
  );

  return (
    <EuiFlexGroup direction="column" gutterSize="m">
      {isFieldShown(fieldAccess.availability) ? (
        <EuiFlexItem>
          <EuiCheckableCard
            id={`${idPrefix}-oneExtraCopy`}
            checkableType="checkbox"
            label={
              <CardLabel title={ONE_EXTRA_COPY_LABEL} description={ONE_EXTRA_COPY_DESCRIPTION} />
            }
            checked={oneExtraCopyField.value}
            disabled={isDisabled || fieldAccess.availability === 'read_only'}
            onChange={(event) => oneExtraCopyField.onChange(event.target.checked)}
            data-test-subj="searchBoostProfileFlyoutOneExtraCopy"
          />
        </EuiFlexItem>
      ) : null}
      {isFieldShown(fieldAccess.prewarm) ? (
        <EuiFlexItem>
          <EuiCheckableCard
            id={`${idPrefix}-prewarm`}
            checkableType="checkbox"
            label={<CardLabel title={PREWARM_LABEL} description={PREWARM_DESCRIPTION} />}
            checked={prewarmField.value}
            disabled={isDisabled || fieldAccess.prewarm === 'read_only'}
            onChange={(event) => {
              const { checked } = event.target;
              prewarmField.onChange(checked);
              if (!checked) {
                pinnedField.onChange(false);
              }
            }}
            data-test-subj="searchBoostProfileFlyoutPrewarm"
          >
            {isFieldShown(fieldAccess.pinned) ? pinnedControl : null}
          </EuiCheckableCard>
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};
