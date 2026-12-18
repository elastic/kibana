/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** PROTOTYPE ONLY. Renders a simulated load error, see `prototype_error_states.ts`. */

import React from 'react';
import { useKibana } from '@kbn/kibana-react-plugin/public';

import type { DataFederationKibanaServices } from '../types';
import { simulatedErrorStrings } from './create_dataset_wizard_i18n';
import {
  ErrorPrompt,
  type ErrorPromptPrimaryAction,
  type ErrorPromptSecondaryAction,
} from './error_prompt';
import { useErrorAiHelp } from './prototype_error_ai_help';
import {
  SIMULATED_ERRORS,
  SIMULATED_ERROR_ACTION_STEP,
  type SimulatedErrorActionId,
  type SimulatedErrorId,
} from './prototype_error_states';
import type { DatasetWizardStepId } from './types';

const ACTION_LABELS: Record<SimulatedErrorActionId, string> = {
  edit_data_source: simulatedErrorStrings.editDataSourceButton,
  check_dataset_path: simulatedErrorStrings.checkDatasetPathButton,
  review_file_settings: simulatedErrorStrings.reviewFileSettingsButton,
};

const ACTION_TEST_SUBJ_SUFFIX: Record<SimulatedErrorActionId, string> = {
  edit_data_source: 'EditDataSource',
  check_dataset_path: 'CheckPath',
  review_file_settings: 'ReviewSettings',
};

export interface PrototypeErrorPromptProps {
  errorId: SimulatedErrorId;
  /** Dataset format, named in the parse error. */
  format?: string;
  /**
   * Adds a Retry button. Only for places with no refresh control of their own near the error,
   * such as the inferred schema import.
   */
  onRetry?: () => void;
  onNavigate: (stepId: DatasetWizardStepId) => void;
  /**
   * Renders in the `data-test-subj` of the prompt (`<prefix>-<errorId>`) and of its actions
   * (`<prefix>Retry`, `<prefix>EditDataSource`, `<prefix>CheckPath`, `<prefix>ReviewSettings`).
   */
  testSubjPrefix: string;
}

export const PrototypeErrorPrompt = ({
  errorId,
  format = '',
  onRetry,
  onNavigate,
  testSubjPrefix,
}: PrototypeErrorPromptProps) => {
  const { services } = useKibana<DataFederationKibanaServices>();
  const permissionsHref = services.docLinks?.links.dataFederation?.grantReadAccess;
  const { isDanger, iconType, getContent } = SIMULATED_ERRORS[errorId];
  const { title, esError, hasPermissionsLink, actions } = getContent(format);
  const showPermissionsLink = Boolean(hasPermissionsLink && permissionsHref);
  const aiHelp = useErrorAiHelp({ error: esError, errorId, testSubjPrefix });

  const runAction = (action: SimulatedErrorActionId) => {
    onNavigate(SIMULATED_ERROR_ACTION_STEP[action]);
  };

  // The action that takes the user to the step where the error can be fixed is the primary one.
  // Without one, Retry (if the step offers it) takes over as the button.
  const [primaryNavigationAction, ...secondaryNavigationActions] = actions;
  const retryIsPrimary = !primaryNavigationAction && Boolean(onRetry);
  const showRetryLink = Boolean(onRetry) && !retryIsPrimary;

  const getPrimaryAction = (): ErrorPromptPrimaryAction | undefined => {
    if (primaryNavigationAction) {
      return {
        label: ACTION_LABELS[primaryNavigationAction],
        onClick: () => runAction(primaryNavigationAction),
        testSubj: `${testSubjPrefix}${ACTION_TEST_SUBJ_SUFFIX[primaryNavigationAction]}`,
      };
    }
    if (retryIsPrimary && onRetry) {
      return {
        label: simulatedErrorStrings.retryButton,
        iconType: 'refresh',
        onClick: onRetry,
        testSubj: `${testSubjPrefix}Retry`,
      };
    }
    return undefined;
  };

  const secondaryActions: ErrorPromptSecondaryAction[] = [
    ...secondaryNavigationActions.map((action) => ({
      label: ACTION_LABELS[action],
      onClick: () => runAction(action),
      testSubj: `${testSubjPrefix}${ACTION_TEST_SUBJ_SUFFIX[action]}`,
    })),
    ...(showRetryLink
      ? [
          {
            label: simulatedErrorStrings.retryButton,
            onClick: onRetry,
            testSubj: `${testSubjPrefix}Retry`,
          },
        ]
      : []),
    ...(showPermissionsLink
      ? [
          {
            label: simulatedErrorStrings.checkPermissionsLink,
            href: permissionsHref,
            testSubj: `${testSubjPrefix}PermissionsLink`,
          },
        ]
      : []),
  ];

  return (
    <ErrorPrompt
      testSubj={`${testSubjPrefix}-${errorId}`}
      testSubjPrefix={testSubjPrefix}
      icon={iconType}
      tone={isDanger ? 'danger' : 'subdued'}
      title={title}
      esError={esError}
      primaryAction={getPrimaryAction()}
      secondaryActions={secondaryActions}
      aiHelp={aiHelp}
    />
  );
};
