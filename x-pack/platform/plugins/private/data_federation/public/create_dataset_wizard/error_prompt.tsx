/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  type EuiIconProps,
} from '@elastic/eui';

import type { EsErrorDetails } from './es_error_details';
import { EsErrorMessage } from './es_error_message';
import { fixedSizeStyles } from './fill_height_styles';
import type { ErrorAiHelp } from './prototype_error_ai_help';

export interface ErrorPromptPrimaryAction {
  label: string;
  onClick: () => void;
  iconType?: string;
  testSubj: string;
}

export interface ErrorPromptSecondaryAction {
  label: string;
  testSubj: string;
  onClick?: () => void;
  href?: string;
}

export interface ErrorPromptProps {
  icon: string;
  tone: EuiIconProps['color'];
  title: string;
  esError: EsErrorDetails;
  /** The button at the top of the actions. */
  primaryAction?: ErrorPromptPrimaryAction;
  /** Links stacked under the primary button and the AI help trigger. */
  secondaryActions?: readonly ErrorPromptSecondaryAction[];
  aiHelp: ErrorAiHelp;
  /** Renders in the `data-test-subj` of the prompt. */
  testSubj: string;
  /** Prefixes the `data-test-subj` of the error message parts and of the AI help. */
  testSubjPrefix: string;
}

/**
 * Shared presentation of every load error in the wizard (simulated or real), so that the Schema,
 * Preview and Review step errors look the same by construction.
 */
export const ErrorPrompt = ({
  icon,
  tone,
  title,
  esError,
  primaryAction,
  secondaryActions = [],
  aiHelp,
  testSubj,
  testSubjPrefix,
}: ErrorPromptProps) => {
  const promptActions = [
    ...(primaryAction
      ? [
          <EuiButton
            key="primary-action"
            size="s"
            iconType={primaryAction.iconType}
            onClick={primaryAction.onClick}
            data-test-subj={primaryAction.testSubj}
          >
            {primaryAction.label}
          </EuiButton>,
        ]
      : []),
    // The AI help goes right under the main action, above the links.
    ...(aiHelp.button ? [aiHelp.button] : []),
    // The links share one flex item so they stack tightly under the button, if there is one.
    ...(secondaryActions.length > 0
      ? [
          <EuiFlexGroup
            key="secondary-actions"
            direction="column"
            alignItems="center"
            gutterSize="s"
            responsive={false}
          >
            {secondaryActions.map(({ label, testSubj: actionTestSubj, onClick, href }) => (
              <EuiFlexItem key={actionTestSubj} grow={false}>
                {href ? (
                  <EuiLink href={href} target="_blank" external data-test-subj={actionTestSubj}>
                    {label}
                  </EuiLink>
                ) : (
                  <EuiLink onClick={onClick} data-test-subj={actionTestSubj}>
                    {label}
                  </EuiLink>
                )}
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>,
        ]
      : []),
  ];

  return (
    <EuiEmptyPrompt
      // Every error state gets Discover's bordered outline; neutral ones only differ in icon tone.
      color="plain"
      hasBorder
      data-test-subj={testSubj}
      // Never shrinks when it sits in a flex column next to a scrolling area.
      css={fixedSizeStyles}
      icon={<EuiIcon type={icon} size="l" color={tone} aria-hidden />}
      paddingSize="m"
      titleSize="xs"
      title={<h2>{title}</h2>}
      body={
        <>
          <EsErrorMessage error={esError} testSubjPrefix={testSubjPrefix} />
          {/* Like Discover, the explanation sits right under the error it explains. */}
          {aiHelp.panel}
        </>
      }
      // No empty actions container for errors that have nothing to offer.
      actions={promptActions.length > 0 ? promptActions : undefined}
    />
  );
};
