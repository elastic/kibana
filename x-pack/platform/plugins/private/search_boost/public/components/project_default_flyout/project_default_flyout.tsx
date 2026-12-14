/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCheckableCard,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFormFieldset,
  EuiFormRow,
  EuiHorizontalRule,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';

import {
  DEFAULT_LABELED_PROFILE_NAMES,
  LABELED_PROFILE_NAMES,
  isConvertedProfileName,
  isManagedProfile,
} from '../../../common/profiles';
import type {
  BoostPeriodSizes,
  BoostProfile,
  BoostProfileType,
  BoostRuleMatch,
} from '../../../common/types';
import {
  CANCEL_BUTTON_LABEL,
  SAVE_CHANGES_BUTTON_LABEL,
  getLabeledProfileMessage,
} from '../../translations';
import type { AppliesToStatus } from '../applies_to_footer/applies_to_footer';
import { AppliesToFooter } from '../applies_to_footer/applies_to_footer';
import {
  BOOST_PROFILE_LABEL,
  CREATE_PROFILE_LINK,
  CUSTOM_PROFILE_OPTION_DESCRIPTION,
  CUSTOM_PROFILE_OPTION_LABEL,
  DEFAULT_PROFILE_BADGE,
  NO_CUSTOM_PROFILES_PLACEHOLDER,
  NO_CUSTOM_PROFILES_TOOLTIPS,
  SELECT_PROFILE_PLACEHOLDER,
  SUBTITLES,
  TITLES,
} from './translations';

export interface ProjectDefaultFlyoutProps {
  type: BoostProfileType;
  /** Name of the default rule that saving updates. */
  ruleName: string;
  /** Available profiles. Only those of `type` are offered in the flyout. */
  profiles: readonly BoostProfile[];
  /** Profile the default rule uses now, checked when the flyout opens. */
  selectedProfileName: string;
  /** What the default rule applies to. */
  matches?: readonly BoostRuleMatch[];
  /** The storage size of the default rule. */
  storageSizeInBytes?: number;
  /** How much data is in each period of the timeline, with the selected profile. */
  periodSizes?: BoostPeriodSizes;
  /** While the selected profile is simulated, or after the simulation fails. */
  simulationStatus?: AppliesToStatus;
  /** Called with the selected profile, once it can be saved. */
  onSelectProfile?: (profileName: string) => void;
  isSaving?: boolean;
  /**
   * Opens the profile form. Resolves with the name of the profile it creates, which then gets
   * selected, and focus returns to the "Create profile" link.
   */
  onCreateProfile: () => Promise<string | undefined>;
  onSave: (profileName: string) => void;
  onClose: () => void;
}

export interface ProjectDefaultFlyoutContentProps extends ProjectDefaultFlyoutProps {
  /** The id of the title, which labels the flyout the content is in. */
  titleId: string;
}

interface Selection {
  option: 'managed' | 'custom';
  managedProfileName?: string;
  /** Kept while a managed profile is checked, so checking the custom option again restores it. */
  customProfileName?: string;
}

const getLabeledOrder = (type: BoostProfileType, profileName: string): number => {
  const index = LABELED_PROFILE_NAMES[type].findIndex((name) => name === profileName);
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
};

const hasManagedProfileCopy = (name: string): boolean => {
  const message = getLabeledProfileMessage(name);
  return Boolean(message?.label && message.description);
};

const isManagedProfileCard = (profile: BoostProfile): boolean =>
  isManagedProfile(profile) && hasManagedProfileCopy(profile.name);

const isCustomDropdownProfile = (profile: BoostProfile): boolean =>
  !isManagedProfileCard(profile) &&
  (!isManagedProfile(profile) || isConvertedProfileName(profile.name));

export const ProjectDefaultFlyoutContent = ({
  type,
  ruleName,
  profiles,
  selectedProfileName,
  matches,
  storageSizeInBytes,
  periodSizes,
  simulationStatus,
  onSelectProfile,
  isSaving = false,
  onCreateProfile,
  onSave,
  onClose,
  titleId,
}: ProjectDefaultFlyoutContentProps) => {
  const radioName = useGeneratedHtmlId({ prefix: 'searchBoostProjectDefaultProfile' });

  const { managedProfiles, customProfiles } = useMemo(() => {
    const profilesOfType = profiles.filter((profile) => profile.type === type);
    return {
      managedProfiles: profilesOfType
        .filter(isManagedProfileCard)
        .sort((a, b) => getLabeledOrder(type, a.name) - getLabeledOrder(type, b.name)),
      customProfiles: profilesOfType.filter(isCustomDropdownProfile),
    };
  }, [profiles, type]);

  const [selection, setSelection] = useState<Selection>(() =>
    customProfiles.some(({ name }) => name === selectedProfileName)
      ? { option: 'custom', customProfileName: selectedProfileName }
      : { option: 'managed', managedProfileName: selectedProfileName }
  );

  const { option, managedProfileName, customProfileName } = selection;
  const isCustomChecked = option === 'custom';
  const selectedName = isCustomChecked ? customProfileName : managedProfileName;
  const isSelectionOffered = (isCustomChecked ? customProfiles : managedProfiles).some(
    ({ name }) => name === selectedName
  );
  const hasCustomProfiles = customProfiles.length > 0;
  // What the footer shows is for the last profile that could be saved, until another can.
  const [shownProfileName, setShownProfileName] = useState(selectedProfileName);
  const shownProfile = profiles.find(({ name }) => name === shownProfileName);

  useEffect(() => {
    if (selectedName && isSelectionOffered) {
      setShownProfileName(selectedName);
      onSelectProfile?.(selectedName);
    }
  }, [selectedName, isSelectionOffered, onSelectProfile]);

  const createProfileButtonRef = useRef<HTMLButtonElement>(null);
  const [profileCreationCount, setProfileCreationCount] = useState(0);

  // After the profile form closes, which can hide this content until the next render.
  useEffect(() => {
    if (profileCreationCount > 0) {
      createProfileButtonRef.current?.focus();
    }
  }, [profileCreationCount]);

  const createProfile = async () => {
    const createdProfileName = await onCreateProfile();
    if (createdProfileName) {
      setSelection((current) => ({
        ...current,
        option: 'custom',
        customProfileName: createdProfileName,
      }));
    }
    setProfileCreationCount((count) => count + 1);
  };

  const customProfileSelect = (
    <EuiSuperSelect
      fullWidth
      compressed
      aria-label={BOOST_PROFILE_LABEL}
      options={customProfiles.map(({ name }) => ({ value: name, inputDisplay: name }))}
      valueOfSelected={customProfileName}
      placeholder={hasCustomProfiles ? SELECT_PROFILE_PLACEHOLDER : NO_CUSTOM_PROFILES_PLACEHOLDER}
      disabled={!isCustomChecked || !hasCustomProfiles}
      onChange={(profileName) =>
        setSelection((current) => ({
          ...current,
          option: 'custom',
          customProfileName: profileName,
        }))
      }
      data-test-subj="searchBoostProjectDefaultCustomSelect"
    />
  );

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{TITLES[type]}</h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="xs" color="subdued">
          <p>{SUBTITLES[type](ruleName)}</p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiFormFieldset legend={{ children: BOOST_PROFILE_LABEL, display: 'hidden' }}>
          <EuiFlexGroup direction="column" gutterSize="m">
            {managedProfiles.map(({ name }) => {
              const message = getLabeledProfileMessage(name);
              if (!message) {
                return null;
              }
              return (
                <EuiFlexItem key={name} grow={false}>
                  <EuiCheckableCard
                    id={`${radioName}-${name}`}
                    name={radioName}
                    value={name}
                    checked={!isCustomChecked && managedProfileName === name}
                    onChange={() =>
                      setSelection((current) => ({
                        ...current,
                        option: 'managed',
                        managedProfileName: name,
                      }))
                    }
                    label={
                      <>
                        <EuiFlexGroup
                          component="span"
                          gutterSize="s"
                          alignItems="center"
                          responsive={false}
                        >
                          <EuiFlexItem component="span" grow={false}>
                            <strong>{message.label}</strong>
                          </EuiFlexItem>
                          {name === DEFAULT_LABELED_PROFILE_NAMES[type] ? (
                            <EuiFlexItem component="span" grow={false}>
                              <EuiBadge data-test-subj="searchBoostProjectDefaultBadge">
                                {DEFAULT_PROFILE_BADGE}
                              </EuiBadge>
                            </EuiFlexItem>
                          ) : null}
                        </EuiFlexGroup>
                        <EuiSpacer size="xs" />
                        <EuiText size="xs">{message.description}</EuiText>
                      </>
                    }
                    data-test-subj={`searchBoostProjectDefaultOption-${name}`}
                  />
                </EuiFlexItem>
              );
            })}
            <EuiFlexItem grow={false}>
              <EuiCheckableCard
                id={`${radioName}-custom`}
                name={radioName}
                value="custom"
                checked={isCustomChecked}
                onChange={() => setSelection((current) => ({ ...current, option: 'custom' }))}
                label={<strong>{CUSTOM_PROFILE_OPTION_LABEL}</strong>}
                data-test-subj="searchBoostProjectDefaultOption-custom"
              >
                <EuiText size="xs">
                  <p>{CUSTOM_PROFILE_OPTION_DESCRIPTION}</p>
                </EuiText>
                <EuiSpacer size="s" />
                <EuiFormRow
                  fullWidth
                  display="rowCompressed"
                  label={BOOST_PROFILE_LABEL}
                  isDisabled={!isCustomChecked}
                  labelAppend={
                    <EuiButtonEmpty
                      size="xs"
                      flush="right"
                      buttonRef={createProfileButtonRef}
                      isDisabled={isSaving}
                      onClick={createProfile}
                      data-test-subj="searchBoostProjectDefaultCreateProfile"
                    >
                      {CREATE_PROFILE_LINK}
                    </EuiButtonEmpty>
                  }
                >
                  {hasCustomProfiles ? (
                    customProfileSelect
                  ) : (
                    <EuiToolTip
                      content={NO_CUSTOM_PROFILES_TOOLTIPS[type]}
                      display="block"
                      anchorProps={{ 'data-test-subj': 'searchBoostProjectDefaultNoCustomTooltip' }}
                    >
                      {/* The select is disabled, so this wrapper takes focus to show the tooltip. */}
                      <div tabIndex={0} data-test-subj="searchBoostProjectDefaultNoCustomTrigger">
                        {customProfileSelect}
                      </div>
                    </EuiToolTip>
                  )}
                </EuiFormRow>
              </EuiCheckableCard>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFormFieldset>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {matches && (storageSizeInBytes !== undefined || simulationStatus) ? (
          <>
            <AppliesToFooter
              type={type}
              matches={matches}
              storageSizeInBytes={storageSizeInBytes}
              profile={shownProfile}
              periodSizes={periodSizes}
              status={simulationStatus}
            />
            <EuiHorizontalRule margin="m" />
          </>
        ) : null}
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              onClick={onClose}
              data-test-subj="searchBoostProjectDefaultCancel"
            >
              {CANCEL_BUTTON_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              isLoading={isSaving}
              isDisabled={!isSelectionOffered}
              onClick={() => {
                if (selectedName && isSelectionOffered) onSave(selectedName);
              }}
              data-test-subj="searchBoostProjectDefaultSave"
            >
              {SAVE_CHANGES_BUTTON_LABEL}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};

export const ProjectDefaultFlyout = (props: ProjectDefaultFlyoutProps) => {
  const titleId = useGeneratedHtmlId({ prefix: 'searchBoostProjectDefaultFlyoutTitle' });
  return (
    <EuiFlyout
      size="m"
      aria-labelledby={titleId}
      onClose={props.onClose}
      data-test-subj={`searchBoostProjectDefaultFlyout-${props.type}`}
    >
      <ProjectDefaultFlyoutContent {...props} titleId={titleId} />
    </EuiFlyout>
  );
};
