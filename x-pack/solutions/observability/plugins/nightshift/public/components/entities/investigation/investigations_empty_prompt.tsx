/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import React from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIllustration,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { searchBarAnalytics } from '@elastic/eui-illustrations';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS } from '../../../common/ebt_constants';
import {
  CREATE_AUTOMATION_BUTTON_LABEL,
  INVESTIGATE_BUTTON_LABEL,
  NO_INVESTIGATIONS_EMPTY_BODY,
  NO_INVESTIGATIONS_EMPTY_TITLE,
} from '../../../common/messages';

export interface InvestigationsEmptyPromptProps {
  /** Defaults to the first-run title; a filtered list passes its own. */
  title?: string;
  /** Opens the start-investigation modal. */
  onStartInvestigation?: () => void;
  /** Opens the automations page. */
  onCreateAutomation?: () => void;
  /** The EBT element of the list that shows the prompt. */
  ebtElement: string;
}

/** The prompt an investigations list shows when it has nothing to list. */
export function InvestigationsEmptyPrompt({
  title = NO_INVESTIGATIONS_EMPTY_TITLE,
  onStartInvestigation,
  onCreateAutomation,
  ebtElement,
}: InvestigationsEmptyPromptProps): React.ReactElement {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="none"
      data-test-subj="nightshiftInvestigationsEmpty"
      css={css`
        box-sizing: border-box;
        overflow: hidden;
        border-radius: ${euiTheme.border.radius.panel};
      `}
    >
      <EuiEmptyPrompt
        color="transparent"
        titleSize="xs"
        paddingSize="m"
        css={css`
          padding-block: ${euiTheme.size.l};
        `}
        icon={
          <EuiIllustration
            type={searchBarAnalytics}
            alt=""
            fullWidth={false}
            css={css`
              max-inline-size: ${euiTheme.base * 5}px;
              margin-inline: auto;
            `}
          />
        }
        title={<h3>{title}</h3>}
        body={
          <EuiText size="s">
            <p>{NO_INVESTIGATIONS_EMPTY_BODY}</p>
          </EuiText>
        }
        actions={
          onStartInvestigation || onCreateAutomation ? (
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              justifyContent="center"
              responsive={false}
              wrap={false}
            >
              {onStartInvestigation && (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    iconType="inspect"
                    onClick={onStartInvestigation}
                    data-test-subj="nightshiftInvestigationsEmptyInvestigate"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.OPEN_START_INVESTIGATION,
                      element: ebtElement,
                    })}
                  >
                    {INVESTIGATE_BUTTON_LABEL}
                  </EuiButton>
                </EuiFlexItem>
              )}
              {onCreateAutomation && (
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="s"
                    onClick={onCreateAutomation}
                    data-test-subj="nightshiftInvestigationsEmptyCreateAutomation"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.VIEW_AUTOMATIONS,
                      element: ebtElement,
                    })}
                  >
                    {CREATE_AUTOMATION_BUTTON_LABEL}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          ) : undefined
        }
      />
    </EuiPanel>
  );
}
