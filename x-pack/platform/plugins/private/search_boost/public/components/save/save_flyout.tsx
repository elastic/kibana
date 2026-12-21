/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { isDefaultRule } from '../../../common/rules';
import type {
  BoostProfile,
  BoostProfileType,
  BoostRule,
  BoostRuleListItem,
} from '../../../common/types';
import { SaveProfileFlyout } from './save_profile_flyout';
import { SaveProjectDefaultFlyout } from './save_project_default_flyout';
import { SaveRuleFlyout } from './save_rule_flyout';

/** A rule or profile to create or edit. Without one, the flyout creates it. */
export type SaveTarget =
  | { kind: 'profile'; profile?: BoostProfile; duplicateOf?: BoostProfile }
  | { kind: 'rule'; rule?: BoostRule; profileName?: string; duplicateOf?: BoostRule }
  | { kind: 'projectDefault'; type: BoostProfileType };

/** Only the profile of a default rule can change, which the project default flyout does. */
export const getRuleEditTarget = (rule: BoostRuleListItem): SaveTarget =>
  isDefaultRule(rule) ? { kind: 'projectDefault', type: rule.type } : { kind: 'rule', rule };

interface SaveFlyoutProps {
  target: SaveTarget;
  /** Opens another flyout in place of this one, as "Save and create rule" does. */
  onOpen: (target: SaveTarget) => void;
  onClose: () => void;
}

/** Creates or edits a rule or profile in a flyout. */
export const SaveFlyout = ({ target, onOpen, onClose }: SaveFlyoutProps) => {
  switch (target.kind) {
    case 'profile':
      return (
        <SaveProfileFlyout
          profile={target.profile}
          duplicateOf={target.duplicateOf}
          onCreateRule={(profileName) => onOpen({ kind: 'rule', profileName })}
          onClose={onClose}
        />
      );
    case 'rule':
      return (
        <SaveRuleFlyout
          rule={target.rule}
          initialProfileName={target.profileName}
          duplicateOf={target.duplicateOf}
          onClose={onClose}
        />
      );
    case 'projectDefault':
      return <SaveProjectDefaultFlyout type={target.type} onClose={onClose} />;
  }
};
