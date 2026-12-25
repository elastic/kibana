/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import type { EuiThemeComputed } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useController, useForm } from 'react-hook-form';

import type {
  BoostProfile,
  BoostProfileType,
  BoostRule,
  BoostRuleInput,
  BoostRuleListItem,
  BoostRuleMatch,
  SimulateBoostResponse,
} from '../../../common/types';
import { validateIndexPattern, validateName } from '../../../common/validation';
import { CANCEL_BUTTON_LABEL, SAVE_CHANGES_BUTTON_LABEL } from '../../translations';
import type { AppliesToStatus } from '../applies_to_footer/applies_to_footer';
import { AppliesToFooter } from '../applies_to_footer/applies_to_footer';
import { FLYOUT_PADDING_SIZE, FullWidthRule } from '../profile_flyout/form_layout';
import { CreateProfileButton } from '../create_profile_button';
import { useCreateProfileButton } from '../use_create_profile_button';
import { getUsage, withStorageSizes } from '../usage';
import { IndexPatternField } from './index_pattern_field';
import { PriorityField, parsePriority } from './priority_field';
import { ProfilePicker } from './profile_picker';
import { TargetList } from './target_list';
import { matchTargets } from './target_matches';
import {
  CREATE_PROFILE_LINK,
  CREATE_RULE_BUTTON_LABEL,
  DESCRIPTION,
  DUPLICATE_PROFILE_HELP_TEXTS,
  INDEX_PATTERN_LABEL,
  LOCKED_PROFILE_HELP_TEXTS,
  NAME_HELP_TEXT,
  NAME_LABEL,
  NAME_TAKEN_ERROR,
  PRIORITY_LABEL,
  PROFILE_HELP_TEXT,
  PROFILE_LABEL,
  PROFILE_REQUIRED_ERROR,
  SELECT_PROFILE_FIRST_TOOLTIP,
  getIndexPatternPlaceholder,
  getPriorityTieError,
  getTitle,
} from './translations';

export type { BoostRuleInput } from '../../../common/types';

export type RuleDraft = Omit<BoostRuleInput, 'name'>;

/** What the rule flyout knows when "Create profile" is clicked. */
export interface CreateProfileForRuleContext {
  /** The type of the rule's selected profile, which the new profile starts with. */
  type?: BoostProfileType;
  /** Set when the rule can't switch types, so the new profile can't either. */
  isRuleTypeLocked: boolean;
  /** The rule's name, left out while a new rule has none. */
  ruleName?: string;
}

export interface RuleFlyoutProps {
  /** The rule to edit. Without one, the flyout creates a rule. */
  rule?: BoostRule;
  /** The profile a new rule starts with. */
  initialProfileName?: string;
  /** A rule to copy into a new one: its settings fill the form, and its type is kept. */
  duplicateOf?: BoostRule;
  /** The name a new rule starts with. */
  initialName?: string;
  profiles: readonly BoostProfile[];
  /** Every existing rule, to catch a duplicate name. */
  rules: readonly BoostRuleListItem[];
  /** The indices and data streams a rule can target, per type. */
  targets: Readonly<Record<BoostProfileType, readonly BoostRuleMatch[]>>;
  isSaving?: boolean;
  /** Passed when saving finds that a boost rule already has the name. */
  isNameTaken?: boolean;
  /** Passed when Elasticsearch rejects the current rule for a tie on save. */
  tiedRuleName?: string;
  /** Called with the rule as entered, once it can be simulated. */
  onDraftChange?: (draft: RuleDraft | undefined) => void;
  simulation?: SimulateBoostResponse;
  simulationStatus?: AppliesToStatus;
  /** The rule that the rule as entered ties with, found by simulating it before save. */
  simulationTiedRuleName?: string;
  /**
   * Opens the profile form. Resolves with the name of the profile it creates, which then gets
   * selected, and focus returns to the "Create profile" link.
   */
  onCreateProfile: (context: CreateProfileForRuleContext) => Promise<string | undefined>;
  onSave: (rule: BoostRuleInput) => void;
  onClose: () => void;
}

export interface RuleFlyoutContentProps extends RuleFlyoutProps {
  /** The id of the title, which labels the flyout the content is in. */
  titleId: string;
}

interface RuleFormValues {
  name: string;
  profileName: string;
  indexPattern: string;
  /**
   * The text in the field, so it can be empty while the user retypes it. Becomes a number on blur
   * and on save.
   */
  priority: string;
}

const getProfileHelpText = (lockedType: BoostProfileType | undefined, isEditing: boolean) => {
  if (!lockedType) {
    return PROFILE_HELP_TEXT;
  }
  return (isEditing ? LOCKED_PROFILE_HELP_TEXTS : DUPLICATE_PROFILE_HELP_TEXTS)[lockedType];
};

const getPriorityStyles = ({ base }: EuiThemeComputed) => css`
  width: ${base * 9}px;
`;

/**
 * The header, body, and footer of the rule flyout, to show in a flyout that can also show the
 * profile form in their place.
 */
export const RuleFlyoutContent = ({
  rule,
  initialProfileName,
  duplicateOf,
  initialName,
  profiles,
  rules,
  targets,
  isSaving = false,
  isNameTaken = false,
  tiedRuleName,
  onDraftChange,
  simulation,
  simulationStatus,
  simulationTiedRuleName,
  titleId,
  onCreateProfile,
  onSave,
  onClose,
}: RuleFlyoutContentProps) => {
  const { euiTheme } = useEuiTheme();
  const source = rule ?? duplicateOf;
  // The rule's type also comes from the rules list, in case its profile is gone.
  const lockedType = source
    ? (profiles.find(({ name }) => name === source.boost_profile)?.type ??
      rules.find(({ name }) => name === source.name)?.type)
    : undefined;

  const { control, handleSubmit, setError, trigger } = useForm<RuleFormValues>({
    mode: 'onTouched',
    defaultValues: {
      name: rule?.name ?? initialName ?? '',
      profileName: source?.boost_profile ?? initialProfileName ?? '',
      indexPattern: source?.index_pattern ?? '',
      priority: String(source?.priority ?? 0),
    },
  });

  const { field: nameField, fieldState: nameState } = useController({
    control,
    name: 'name',
    rules: {
      validate: (name) => {
        if (rule) {
          return true;
        }
        const error = validateName(name);
        if (error) {
          return error.message;
        }
        return rules.some((existing) => existing.name === name) ? NAME_TAKEN_ERROR : true;
      },
    },
  });

  const { field: profileField, fieldState: profileState } = useController({
    control,
    name: 'profileName',
    rules: {
      validate: (profileName) =>
        profiles.some(({ name }) => name === profileName) ? true : PROFILE_REQUIRED_ERROR,
      deps: ['priority'],
    },
  });

  // A profile the user just created is selected before the list has it, so it fails the check
  // until the list loads again.
  const isProfileTouched = profileState.isTouched;
  useEffect(() => {
    if (isProfileTouched) {
      trigger('profileName');
    }
  }, [profiles, isProfileTouched, trigger]);

  // A ref, since the form validates on save before it renders again.
  const hasTriedToSave = useRef(false);
  const { field: indexPatternField, fieldState: indexPatternState } = useController({
    control,
    name: 'indexPattern',
    rules: {
      validate: (indexPattern) => {
        const error = validateIndexPattern(indexPattern);
        // An empty pattern, as left by the clear button, is only an error once the user tries to save.
        if (error?.code === 'required' && !hasTriedToSave.current) {
          return true;
        }
        return error?.message ?? true;
      },
      deps: ['priority'],
    },
  });

  const { field: priorityField, fieldState: priorityState } = useController({
    control,
    name: 'priority',
  });
  const priorityError =
    priorityState.error?.message ??
    (simulationTiedRuleName ? getPriorityTieError(simulationTiedRuleName) : undefined);
  const isTied = priorityState.error?.type === 'tie' || simulationTiedRuleName !== undefined;

  // Waits for saving to end, since the field is disabled until then and can't take focus.
  useEffect(() => {
    if (tiedRuleName && !isSaving) {
      setError(
        'priority',
        { type: 'tie', message: getPriorityTieError(tiedRuleName) },
        { shouldFocus: true }
      );
    }
  }, [tiedRuleName, isSaving, setError]);

  useEffect(() => {
    if (isNameTaken && !isSaving && !rule) {
      setError('name', { type: 'taken', message: NAME_TAKEN_ERROR }, { shouldFocus: true });
    }
  }, [isNameTaken, isSaving, rule, setError]);

  const selectedProfile = profiles.find(({ name }) => name === profileField.value);
  const type = selectedProfile?.type;

  const draft = useMemo(
    (): RuleDraft | undefined =>
      type && !validateIndexPattern(indexPatternField.value)
        ? {
            boost_profile: profileField.value,
            index_pattern: indexPatternField.value,
            priority: parsePriority(priorityField.value),
          }
        : undefined,
    [type, profileField.value, indexPatternField.value, priorityField.value]
  );

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);

  const matchedTargets = useMemo(() => {
    const matched = type ? matchTargets(indexPatternField.value, targets[type]) : [];
    const outrankedBy = new Map(Object.entries(simulation?.outrankedByRuleNames ?? {}));
    return withStorageSizes(
      matched.map((target) =>
        target.matchType === 'exact'
          ? { ...target, outrankedByRuleName: outrankedBy.get(target.name) }
          : target
      ),
      simulation?.storageSizes
    );
  }, [type, indexPatternField.value, targets, simulation]);
  const exactMatches = matchedTargets.filter(({ matchType }) => matchType === 'exact');
  const { storageSizeInBytes } = getUsage(exactMatches);

  const { buttonRef: createProfileButtonRef, createProfile } = useCreateProfileButton(() => {
    const ruleName = rule?.name ?? nameField.value.trim();
    return onCreateProfile({
      type: lockedType ?? type,
      isRuleTypeLocked: lockedType !== undefined,
      ruleName: ruleName || undefined,
    });
  }, profileField.onChange);

  const save = ({ name, profileName, indexPattern, priority }: RuleFormValues) =>
    onSave({
      name: rule?.name ?? name,
      boost_profile: profileName,
      index_pattern: indexPattern,
      priority: parsePriority(priority),
    });

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{getTitle(rule, duplicateOf)}</h2>
        </EuiTitle>
        <EuiSpacer size="xs" />
        <EuiText size="xs" color="subdued">
          <p>{DESCRIPTION}</p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {rule ? null : (
          <EuiFormRow
            display="rowCompressed"
            fullWidth
            label={NAME_LABEL}
            helpText={NAME_HELP_TEXT}
            isInvalid={Boolean(nameState.error)}
            error={nameState.error?.message}
          >
            <EuiFieldText
              fullWidth
              compressed
              value={nameField.value}
              isInvalid={Boolean(nameState.error)}
              disabled={isSaving}
              inputRef={nameField.ref}
              onChange={(event) => nameField.onChange(event.target.value)}
              onBlur={nameField.onBlur}
              data-test-subj="searchBoostRuleFlyoutName"
            />
          </EuiFormRow>
        )}
        <EuiFormRow
          display="rowCompressed"
          fullWidth
          label={PROFILE_LABEL}
          labelAppend={
            <CreateProfileButton
              buttonRef={createProfileButtonRef}
              isDisabled={isSaving}
              onClick={createProfile}
              data-test-subj="searchBoostRuleFlyoutCreateProfile"
            >
              {CREATE_PROFILE_LINK}
            </CreateProfileButton>
          }
          helpText={getProfileHelpText(lockedType, rule !== undefined)}
          isInvalid={Boolean(profileState.error)}
          error={profileState.error?.message}
        >
          <ProfilePicker
            profiles={profiles}
            lockedType={lockedType}
            value={profileField.value}
            isDisabled={isSaving}
            isInvalid={Boolean(profileState.error)}
            inputRef={profileField.ref}
            onChange={profileField.onChange}
            onBlur={profileField.onBlur}
          />
        </EuiFormRow>
        <EuiSpacer size="m" />
        <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
          <EuiFlexItem>
            <EuiFormRow
              display="rowCompressed"
              fullWidth
              label={INDEX_PATTERN_LABEL}
              isInvalid={Boolean(indexPatternState.error)}
              error={indexPatternState.error?.message}
            >
              <IndexPatternField
                value={indexPatternField.value}
                placeholder={getIndexPatternPlaceholder(type ?? 'indices')}
                isDisabled={isSaving || !type}
                disabledTooltip={type ? undefined : SELECT_PROFILE_FIRST_TOOLTIP}
                isInvalid={Boolean(indexPatternState.error)}
                inputRef={indexPatternField.ref}
                onChange={indexPatternField.onChange}
                onBlur={indexPatternField.onBlur}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem grow={false} css={getPriorityStyles(euiTheme)}>
            <EuiFormRow
              display="rowCompressed"
              label={PRIORITY_LABEL}
              isInvalid={Boolean(priorityError)}
              error={priorityError}
            >
              <PriorityField
                value={priorityField.value}
                isDisabled={isSaving}
                isInvalid={Boolean(priorityError)}
                inputRef={priorityField.ref}
                onChange={priorityField.onChange}
                onBlur={priorityField.onBlur}
              />
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
        {type ? (
          <>
            <EuiSpacer size="m" />
            <TargetList
              key={type}
              type={type}
              pattern={indexPatternField.value}
              targets={matchedTargets}
              isDisabled={isSaving}
              isUnresolved={simulationStatus === 'failed'}
              onSelect={indexPatternField.onChange}
            />
          </>
        ) : null}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {type && exactMatches.length > 0 && !isTied ? (
          <>
            <AppliesToFooter
              type={type}
              matches={exactMatches}
              storageSizeInBytes={storageSizeInBytes}
              periodSizes={simulation?.periodSizes ?? {}}
              profile={selectedProfile}
              status={simulationStatus}
            />
            <FullWidthRule margin="m" />
          </>
        ) : null}
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              flush="left"
              isDisabled={isSaving}
              onClick={onClose}
              data-test-subj="searchBoostRuleFlyoutCancel"
            >
              {CANCEL_BUTTON_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              isLoading={isSaving}
              onClick={() => {
                hasTriedToSave.current = true;
                return handleSubmit(save)();
              }}
              data-test-subj="searchBoostRuleFlyoutSave"
            >
              {rule ? SAVE_CHANGES_BUTTON_LABEL : CREATE_RULE_BUTTON_LABEL}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};

/** Creates or edits a boost rule, in a flyout of its own. */
export const RuleFlyout = (props: RuleFlyoutProps) => {
  const { onClose } = props;
  const titleId = useGeneratedHtmlId({ prefix: 'searchBoostRuleFlyoutTitle' });

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={titleId}
      onClose={onClose}
      data-test-subj="searchBoostRuleFlyout"
    >
      <RuleFlyoutContent {...props} titleId={titleId} />
    </EuiFlyout>
  );
};
