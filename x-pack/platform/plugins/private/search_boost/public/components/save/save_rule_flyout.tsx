/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import { v4 as uuidv4 } from 'uuid';
import { EuiFlyout, useGeneratedHtmlId } from '@elastic/eui';
import { getIndicesFieldDefaults } from '../../../common/profile_restrictions';
import type { BoostRule, SimulateBoostResponse } from '../../../common/types';
import {
  useBoostLimits,
  useBoostLists,
  useBoostSimulation,
  useBoostTargets,
  useProfileFieldAccess,
} from '../../api';
import { useSearchBoostServices } from '../../services_context';
import type { AppliesToStatus } from '../applies_to_footer/applies_to_footer';
import { FLYOUT_PADDING_SIZE } from '../profile_flyout/form_layout';
import { ProfileFlyoutContent } from '../profile_flyout/profile_flyout';
import {
  SAVE_AND_USE_IN_RULE_BUTTON_LABEL,
  getCreateForRuleTitle,
} from '../profile_flyout/translations';
import type {
  BoostRuleInput,
  CreateProfileForRuleContext,
  RuleDraft,
} from '../rule_flyout/rule_flyout';
import { RuleFlyoutContent } from '../rule_flyout/rule_flyout';
import { getTitle } from '../rule_flyout/translations';
import { getCopyName } from '../copy_name';
import { FlyoutLoadState } from './flyout_load_state';
import { getSaveErrorAttributes } from './save_actions';
import { getFormBehindStyles, useProfileForm } from './use_profile_form';
import { useRuleSave } from './use_save';

const SIMULATION_DELAY_MS = 300;

// The name doesn't change what a rule matches, and a new rule may not have one yet. A unique one
// can't replace a saved rule in the simulation.
const getNewRuleSimulationName = () => `search-boost-new-rule-${uuidv4()}`;

const isSameRule = (draft: RuleDraft, rule: BoostRule) =>
  draft.boost_profile === rule.boost_profile &&
  draft.index_pattern === rule.index_pattern &&
  draft.priority === rule.priority;

export interface SaveRuleFlyoutProps {
  /** The rule to edit. Without one, the flyout creates a rule. */
  rule?: BoostRule;
  /** The profile a new rule starts with. */
  initialProfileName?: string;
  /** A rule to copy into a new one, under a suggested name. */
  duplicateOf?: BoostRule;
  onClose: () => void;
}

/**
 * Creates or edits a boost rule, loading what the form needs and saving on its own. "Create
 * profile" shows the profile form in its place, which returns to the rule with the new profile.
 */
export const SaveRuleFlyout = ({
  rule,
  initialProfileName,
  duplicateOf,
  onClose,
}: SaveRuleFlyoutProps) => {
  const { http } = useSearchBoostServices();
  const ruleTitleId = useGeneratedHtmlId({ prefix: 'searchBoostRuleFlyoutTitle' });
  const profileTitleId = useGeneratedHtmlId({ prefix: 'searchBoostProfileFlyoutTitle' });
  const listsQuery = useBoostLists(http);
  const targetsQuery = useBoostTargets(http);
  const limitsQuery = useBoostLimits(http);
  const fieldAccessQuery = useProfileFieldAccess(http);
  const ruleSave = useRuleSave();
  const { profileForm, openProfileForm, closeProfileForm, saveProfile, ...profileSave } =
    useProfileForm<CreateProfileForRuleContext>();
  const [newRuleSimulationName] = useState(getNewRuleSimulationName);
  const [draft, setDraft] = useState<RuleDraft>();
  const [simulatedDraft, setSimulatedDraft] = useState<RuleDraft>();
  // The details page may have simulated the rule as opened already.
  useDebounce(
    () => setSimulatedDraft(draft),
    rule && draft && isSameRule(draft, rule) ? 0 : SIMULATION_DELAY_MS,
    [draft]
  );
  const {
    data: lastSimulation,
    isPreviousData,
    isLoading,
    isError,
    error: simulationError,
  } = useBoostSimulation(
    http,
    simulatedDraft && { rule: { name: rule?.name ?? newRuleSimulationName, ...simulatedDraft } },
    { keepPreviousData: true }
  );
  const isSimulationOutdated = simulatedDraft !== draft || isPreviousData;
  const simulationTiedRuleName =
    isError && !isSimulationOutdated
      ? getSaveErrorAttributes(simulationError)?.tiedRuleName
      : undefined;
  const getSimulationStatus = (): AppliesToStatus | undefined => {
    if (draft && (isSimulationOutdated || isLoading)) {
      return 'loading';
    }
    return isError ? 'failed' : undefined;
  };
  // Until the draft as entered is simulated, the size of each target still holds, but its totals
  // and what outranks it may not.
  const simulation = useMemo(
    (): SimulateBoostResponse | undefined =>
      lastSimulation && isSimulationOutdated
        ? { storageSizes: lastSimulation.storageSizes, outrankedByRuleNames: {} }
        : lastSimulation,
    [lastSimulation, isSimulationOutdated]
  );

  const { data: lists } = listsQuery;
  const { data: targets } = targetsQuery;
  const { data: limits } = limitsQuery;
  const { data: fieldAccess } = fieldAccessQuery;

  const saveRule = async (input: BoostRuleInput) => {
    if (await ruleSave.save(input, rule === undefined)) {
      onClose();
    }
  };

  return (
    <EuiFlyout
      size="m"
      paddingSize={FLYOUT_PADDING_SIZE}
      aria-labelledby={profileForm ? profileTitleId : ruleTitleId}
      onClose={onClose}
      data-test-subj="searchBoostRuleFlyout"
    >
      {lists && targets && limits && fieldAccess ? (
        <>
          <div css={getFormBehindStyles(!profileForm)} data-test-subj="searchBoostRuleFlyoutForm">
            <RuleFlyoutContent
              titleId={ruleTitleId}
              rule={rule}
              initialProfileName={initialProfileName}
              duplicateOf={duplicateOf}
              initialName={duplicateOf && getCopyName(duplicateOf.name, lists.rules)}
              profiles={lists.profiles}
              rules={lists.rules}
              targets={targets}
              isSaving={ruleSave.isSaving}
              isNameTaken={ruleSave.isNameTaken}
              tiedRuleName={ruleSave.tiedRuleName}
              simulation={simulation}
              simulationStatus={getSimulationStatus()}
              simulationTiedRuleName={simulationTiedRuleName}
              onDraftChange={setDraft}
              onCreateProfile={openProfileForm}
              onSave={saveRule}
              onClose={onClose}
            />
          </div>
          {profileForm ? (
            <ProfileFlyoutContent
              titleId={profileTitleId}
              title={getCreateForRuleTitle(profileForm.context.ruleName)}
              type={profileForm.context.type}
              isTypeFixed={profileForm.context.isRuleTypeLocked}
              limits={limits}
              fieldAccess={fieldAccess}
              indicesDefaults={getIndicesFieldDefaults(lists.profiles, fieldAccess.indices)}
              saveButtons={[
                {
                  id: 'saveAndUse',
                  label: SAVE_AND_USE_IN_RULE_BUTTON_LABEL,
                  onSave: saveProfile,
                },
              ]}
              isSaving={profileSave.isSaving}
              isNameTaken={profileSave.isNameTaken}
              onBack={() => closeProfileForm()}
              onClose={onClose}
            />
          ) : null}
        </>
      ) : (
        <FlyoutLoadState
          title={getTitle(rule, duplicateOf)}
          titleId={ruleTitleId}
          queries={[listsQuery, targetsQuery, limitsQuery, fieldAccessQuery]}
        />
      )}
    </EuiFlyout>
  );
};
