/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { EsqlControlType, VariableNamePrefix } from '@kbn/esql-types';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiFieldText,
  EuiFormRow,
  EuiSuperSelect,
  EuiSpacer,
  EuiFlyoutFooter,
  EuiFlexGroup,
  EuiFlexItem,
  EuiButtonEmpty,
  EuiButton,
  EuiFlyoutHeader,
  EuiTitle,
  EuiBetaBadge,
  EuiToolTip,
  EuiCode,
  EuiIconTip,
  EuiLink,
  EuiText,
  useEuiMemoizedStyles,
} from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ServiceDeps } from '../../../kibana_services';
import { checkVariableExistence } from './helpers';

const controlTypeOptions = [
  {
    label: i18n.translate('esql.flyout.controlTypeOptions.staticValuesLabel', {
      defaultMessage: 'Static values',
    }),
    'data-test-subj': 'staticValues',
    key: EsqlControlType.STATIC_VALUES,
  },
  {
    label: i18n.translate('esql.flyout.controlTypeOptions.valuesFromQueryLabel', {
      defaultMessage: 'Values from a query',
    }),
    'data-test-subj': 'valuesFromQuery',
    key: EsqlControlType.VALUES_FROM_QUERY,
  },
];

export function ControlType({
  isDisabled,
  initialControlFlyoutType,
  onFlyoutTypeChange,
}: {
  isDisabled: boolean;
  initialControlFlyoutType: EsqlControlType;
  onFlyoutTypeChange?: (flyoutType: EsqlControlType) => void;
}) {
  const superSelectOptions = controlTypeOptions.map((opt) => ({
    value: opt.key,
    inputDisplay: opt.label,
    'data-test-subj': opt['data-test-subj'],
  }));

  const typeInfoTooltip = isDisabled
    ? i18n.translate('esql.flyout.controlTypeOptionsOptions.disabledInfoTooltip', {
        defaultMessage:
          'Where the control’s options come from. Variables starting with ?? stand for field or function names. They only support static values.',
      })
    : i18n.translate('esql.flyout.controlTypeOptionsOptions.infoTooltip', {
        defaultMessage:
          'Where the control’s options come from: values you enter yourself, or the results of a query.',
      });

  return (
    <>
      <EuiFormRow
        label={
          <>
            {i18n.translate('esql.flyout.controlTypeOptionsOptions.label', {
              defaultMessage: 'Type',
            })}{' '}
            <EuiIconTip color="subdued" content={typeInfoTooltip} />
          </>
        }
        fullWidth
      >
        <EuiSuperSelect
          options={superSelectOptions}
          valueOfSelected={initialControlFlyoutType}
          onChange={(value) => onFlyoutTypeChange?.(value)}
          fullWidth
          disabled={isDisabled}
          compressed
          data-test-subj="esqlControlTypeDropdown"
          popoverProps={{
            'data-test-subj': 'esqlControlTypeInputPopover',
          }}
        />
      </EuiFormRow>
      <EuiSpacer size="m" />
    </>
  );
}

export function VariableName({
  variableName,
  isControlInEditMode,
  esqlVariables = [],
  onVariableNameChange,
}: {
  variableName: string;
  isControlInEditMode: boolean;
  esqlVariables?: ESQLControlVariable[];
  onVariableNameChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const {
    services: { docLinks },
  } = useKibana<ServiceDeps>();
  const learnMoreLink = (
    <EuiLink href={docLinks?.links.query.queryESQLVariableControls ?? ''} target="_blank">
      {i18n.translate('esql.flyout.variableName.learnMore', {
        defaultMessage: 'Learn more',
      })}
    </EuiLink>
  );

  const helpText = variableName.startsWith(VariableNamePrefix.IDENTIFIER) ? (
    <FormattedMessage
      id="esql.flyout.variableName.fieldsHelpText"
      defaultMessage="Variables starting with {fieldsPrefix} stand for field or function names, such as {fieldExample} or {functionExample}. To use a value instead, start the variable name with {valuesPrefix}. {learnMoreLink}"
      values={{
        fieldsPrefix: <EuiCode>??</EuiCode>,
        fieldExample: <EuiCode>bytes</EuiCode>,
        functionExample: <EuiCode>AVG</EuiCode>,
        valuesPrefix: <EuiCode>?</EuiCode>,
        learnMoreLink,
      }}
    />
  ) : (
    <FormattedMessage
      id="esql.flyout.variableName.valuesHelpText"
      defaultMessage="Variables starting with {valuesPrefix} stand for values, such as {textExample} or {numberExample}. To use a field or function name instead, start the variable name with {fieldsPrefix}. {learnMoreLink}"
      values={{
        valuesPrefix: <EuiCode>?</EuiCode>,
        textExample: <EuiCode>web-01</EuiCode>,
        numberExample: <EuiCode>200</EuiCode>,
        fieldsPrefix: <EuiCode>??</EuiCode>,
        learnMoreLink,
      }}
    />
  );
  const isDisabledTooltipText = i18n.translate('esql.flyout.variableName.disabledTooltip', {
    defaultMessage: 'You can’t edit a variable name after it’s been created.',
  });
  const variableNameWithoutQuestionmark = variableName.replace(/^\?+/, '');
  const variableExists =
    checkVariableExistence(esqlVariables, variableName) && !isControlInEditMode;
  const errorMessage = !variableNameWithoutQuestionmark
    ? i18n.translate('esql.flyout.variableName.error', {
        defaultMessage: 'Variable name is required',
      })
    : variableExists
      ? i18n.translate('esql.flyout.variableNameExists.error', {
          defaultMessage: 'Variable name already exists',
        })
      : undefined;
  const nameField = (
    <EuiFieldText
      placeholder={i18n.translate('esql.flyout.variableName.placeholder', {
        defaultMessage: 'Set a variable name',
      })}
      disabled={isControlInEditMode}
      value={variableName}
      onChange={onVariableNameChange}
      aria-label={i18n.translate('esql.flyout.variableName.placeholder', {
        defaultMessage: 'Set a variable name',
      })}
      data-test-subj="esqlVariableName"
      fullWidth
      compressed
      tabIndex={0}
    />
  );
  return (
    <EuiFormRow
      label={i18n.translate('esql.flyout.variableName.label', {
        defaultMessage: 'Variable name',
      })}
      helpText={isControlInEditMode ? undefined : helpText}
      fullWidth
      autoFocus
      isInvalid={!variableNameWithoutQuestionmark || variableExists}
      error={errorMessage}
    >
      {isControlInEditMode ? (
        <EuiToolTip
          content={isDisabledTooltipText}
          css={css`
            width: 100%;
          `}
          display="block"
        >
          {nameField}
        </EuiToolTip>
      ) : (
        nameField
      )}
    </EuiFormRow>
  );
}

export function Header({
  isInEditMode,
  ariaLabelledBy,
}: {
  isInEditMode: boolean;
  ariaLabelledBy: string;
}) {
  return (
    <EuiFlyoutHeader hasBorder>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h2 id={ariaLabelledBy}>
              {isInEditMode
                ? i18n.translate('esql.flyout.editTitle', {
                    defaultMessage: 'Edit variable control',
                  })
                : i18n.translate('esql.flyout.title', {
                    defaultMessage: 'Create variable control',
                  })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip
            title={i18n.translate('esql.flyout.experimentalLabel.title', {
              defaultMessage: 'Technical preview',
            })}
            content={i18n.translate('esql.flyout.experimentalLabel.content', {
              defaultMessage: 'ES|QL variables are currently on Technical preview.',
            })}
          >
            <EuiBetaBadge
              label=""
              iconType="flask"
              size="s"
              tabIndex={0}
              css={css`
                vertical-align: middle;
              `}
            />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      {!isInEditMode ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s">
            <p>
              {i18n.translate('esql.flyout.intro', {
                defaultMessage:
                  'Create a variable that you can insert in your ES|QL queries. When used, it appears as a control on your dashboard or in Discover.',
              })}
            </p>
          </EuiText>
        </>
      ) : null}
    </EuiFlyoutHeader>
  );
}

export function Footer({
  type,
  isSaveDisabled,
  closeFlyout,
  onCreateControl,
  onCancelControl,
}: {
  type: EsqlControlType;
  isSaveDisabled: boolean;
  closeFlyout: () => void;
  onCreateControl: () => void;
  onCancelControl?: () => void;
}) {
  const disabledTooltipAnchorStyle = useEuiMemoizedStyles(() => css({ cursor: 'not-allowed' }));

  const onCancel = useCallback(() => {
    closeFlyout();
    onCancelControl?.();
  }, [closeFlyout, onCancelControl]);

  return (
    <EuiFlyoutFooter>
      <EuiFlexGroup justifyContent="spaceBetween">
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            id="lnsCancelEditOnFlyFlyout"
            onClick={onCancel}
            flush="left"
            aria-label={i18n.translate('esql.flyout..cancelFlyoutAriaLabel', {
              defaultMessage: 'Cancel applied changes',
            })}
            data-test-subj="cancelEsqlControlsFlyoutButton"
          >
            {i18n.translate('esql.flyout.cancelLabel', {
              defaultMessage: 'Cancel',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip
            anchorProps={{ css: isSaveDisabled ? disabledTooltipAnchorStyle : undefined }}
            content={
              !isSaveDisabled
                ? undefined
                : type === EsqlControlType.STATIC_VALUES
                  ? i18n.translate('esql.flyout.staticValues.saveTooltip', {
                      defaultMessage: 'Add at least one value to save.',
                    })
                  : i18n.translate('esql.flyout.valuesFromQuery.saveTooltip', {
                      defaultMessage: 'Add a valid query to save.',
                    })
            }
          >
            <EuiButton
              onClick={onCreateControl}
              fill
              aria-label={i18n.translate('esql.flyout..applyFlyoutAriaLabel', {
                defaultMessage: 'Apply changes',
              })}
              disabled={isSaveDisabled}
              hasAriaDisabled={isSaveDisabled}
              color="primary"
              iconType="check"
              data-test-subj="saveEsqlControlsFlyoutButton"
            >
              {i18n.translate('esql.flyout.saveLabel', {
                defaultMessage: 'Save',
              })}
            </EuiButton>
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiFlyoutFooter>
  );
}
