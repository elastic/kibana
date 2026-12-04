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
import { EsqlControlType, ESQLVariableType } from '@kbn/esql-types';
import { FormattedMessage } from '@kbn/i18n-react';
import { TooltipWrapper } from '@kbn/visualization-utils';
import {
  EuiFieldText,
  EuiFormRow,
  EuiSuperSelect,
  EuiRadioGroup,
  EuiButtonGroup,
  EuiSpacer,
  EuiSwitch,
  type EuiSwitchEvent,
  EuiFlyoutFooter,
  EuiFlexGroup,
  EuiFlexItem,
  EuiButtonEmpty,
  EuiButton,
  EuiLink,
  EuiFlyoutHeader,
  EuiTitle,
  EuiBetaBadge,
  EuiToolTip,
  EuiText,
  EuiTextColor,
  EuiCode,
  EuiCallOut,
  useEuiTheme,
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

const minimumWidthButtonGroup = [
  {
    id: `small`,
    label: i18n.translate('esql.flyout.minimumWidth.small', {
      defaultMessage: 'Small',
    }),
  },
  {
    id: `medium`,
    label: i18n.translate('esql.flyout.minimumWidth.medium', {
      defaultMessage: 'Medium',
    }),
  },
  {
    id: `large`,
    label: i18n.translate('esql.flyout.minimumWidth.large', {
      defaultMessage: 'Large',
    }),
  },
];

const selectionTypeOptions = [
  {
    id: 'single',
    label: i18n.translate('esql.flyout.selectionType.single', {
      defaultMessage: 'Only allow a single selection',
    }),
  },
  {
    id: 'multi',
    label: i18n.translate('esql.flyout.selectionType.multi', {
      defaultMessage: 'Allow multiple selections',
    }),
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

  return (
    <>
      <TooltipWrapper
        tooltipContent={i18n.translate('esql.flyout.controlTypeOptionsOptions.disabledTooltip', {
          defaultMessage:
            'Currently, only the [Static values] type is available to replace functions or field names.',
        })}
        condition={isDisabled}
        anchorProps={{
          css: { width: '100%' },
        }}
      >
        <EuiFormRow
          label={i18n.translate('esql.flyout.controlTypeOptionsOptions.label', {
            defaultMessage: 'Type',
          })}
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
      </TooltipWrapper>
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
  const tooltipContent = i18n.translate('esql.flyout.variableName.tooltipText', {
    defaultMessage:
      'Start your control name with ? to replace values or with ?? to replace field names or functions.',
  });

  const helpText = (
    <FormattedMessage
      id="esql.flyout.variableName.helpText"
      defaultMessage="Start your control name with {valuesPrefix} to replace {valuesBold} or with {fieldsPrefix} to replace {fieldsBold} or {functionsBold}."
      values={{
        valuesPrefix: <EuiCode>?</EuiCode>,
        fieldsPrefix: <EuiCode>??</EuiCode>,
        valuesBold: <strong>values</strong>,
        fieldsBold: <strong>fields</strong>,
        functionsBold: <strong>functions</strong>,
      }}
    />
  );
  const isDisabledTooltipText = i18n.translate('esql.flyout.variableName.disabledTooltip', {
    defaultMessage: 'You can’t edit a control name after it’s been created.',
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
  return (
    <EuiFormRow
      label={i18n.translate('esql.flyout.variableName.label', {
        defaultMessage: 'Name',
      })}
      helpText={helpText}
      fullWidth
      autoFocus
      isInvalid={!variableNameWithoutQuestionmark || variableExists}
      error={errorMessage}
    >
      <EuiToolTip
        content={isControlInEditMode ? isDisabledTooltipText : tooltipContent}
        css={css`
          width: 100%;
        `}
        display="block"
      >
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
      </EuiToolTip>
    </EuiFormRow>
  );
}

export function ControlLabel({
  label,
  onLabelChange,
}: {
  label: string;
  onLabelChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const theme = useEuiTheme();

  return (
    <EuiFormRow
      label={i18n.translate('esql.flyout.label.label', {
        defaultMessage: 'Label',
      })}
      labelAppend={
        <EuiText size="xs">
          <EuiTextColor color="subdued">
            {i18n.translate('esql.flyout.label.extraLabel', {
              defaultMessage: 'Optional',
            })}
          </EuiTextColor>
        </EuiText>
      }
      fullWidth
      css={css`
        margin-block-start: ${theme.euiTheme.size.base};
      `}
    >
      <EuiFieldText
        placeholder={i18n.translate('esql.flyout.label.placeholder', {
          defaultMessage: 'Set a label',
        })}
        value={label}
        onChange={onLabelChange}
        aria-label={i18n.translate('esql.flyout.label.placeholder', {
          defaultMessage: 'Set a label',
        })}
        data-test-subj="esqlControlLabel"
        fullWidth
        compressed
      />
    </EuiFormRow>
  );
}

export function ControlWidth({
  minimumWidth,
  grow,
  hideFitToSpace,
  onMinimumSizeChange,
  onGrowChange,
}: {
  minimumWidth: string;
  grow: boolean;
  hideFitToSpace: boolean;
  onMinimumSizeChange: (id: string) => void;
  onGrowChange: (e: EuiSwitchEvent) => void;
}) {
  return (
    <>
      <EuiFormRow
        label={i18n.translate('esql.flyout.minimumWidth.label', {
          defaultMessage: 'Minimum width',
        })}
        fullWidth
      >
        <EuiButtonGroup
          legend={i18n.translate('esql.flyout.minimumWidth.label', {
            defaultMessage: 'Minimum width',
          })}
          options={minimumWidthButtonGroup}
          idSelected={minimumWidth}
          onChange={(id) => onMinimumSizeChange(id)}
          type="single"
          isFullWidth
          data-test-subj="esqlControlMinimumWidth"
        />
      </EuiFormRow>
      {!hideFitToSpace && (
        <>
          <EuiSpacer size="m" />
          <EuiSwitch
            compressed
            label={i18n.translate('esql.flyout.grow.label', {
              defaultMessage: 'Expand width to fit available space',
            })}
            color="primary"
            checked={grow ?? false}
            onChange={(e) => onGrowChange(e)}
            data-test-subj="esqlControlGrow"
          />
        </>
      )}
    </>
  );
}

export function ControlSelectionType({
  singleSelect,
  onSelectionTypeChange,
}: {
  singleSelect: boolean;
  onSelectionTypeChange: (isSingleSelect: boolean) => void;
}) {
  const theme = useEuiTheme();
  const {
    services: { docLinks },
  } = useKibana<ServiceDeps>();
  const multiValuesGuideLink = docLinks?.links.query.queryESQLMultiValueControls ?? '';
  const mvIntersectsLink = docLinks?.links.query.queryESQLMvIntersects ?? '';
  return (
    <>
      <EuiSpacer size="m" />
      <EuiFormRow
        label={i18n.translate('esql.flyout.selectionType.label', {
          defaultMessage: 'Selections',
        })}
        fullWidth
      >
        <EuiRadioGroup
          compressed
          options={selectionTypeOptions}
          idSelected={singleSelect ? 'single' : 'multi'}
          onChange={(id) => {
            const newSingleSelect = id === 'single';
            onSelectionTypeChange(newSingleSelect);
          }}
          name="selectionType"
          data-test-subj="esqlControlSelectionType"
        />
      </EuiFormRow>
      {!singleSelect ? (
        <>
          <EuiSpacer size="m" />
          <EuiCallOut
            announceOnMount
            size="s"
            color="primary"
            iconType="info"
            css={css`
              .euiText {
                color: ${theme.euiTheme.colors.textPrimary} !important;
              }
            `}
          >
            <EuiText size="s">
              <FormattedMessage
                id="esql.flyout.selectionType.callout"
                defaultMessage="You must use {mvContainsLink} or {mvIntersectsLink} in your ES|QL query for multi-select controls to work."
                values={{
                  mvContainsLink: (
                    <EuiLink href={multiValuesGuideLink} target="_blank">
                      MV_CONTAINS
                    </EuiLink>
                  ),
                  mvIntersectsLink: (
                    <EuiLink href={mvIntersectsLink} target="_blank">
                      MV_INTERSECTS
                    </EuiLink>
                  ),
                }}
              />
            </EuiText>
          </EuiCallOut>
        </>
      ) : null}
    </>
  );
}

export function AllowAny({
  allowAny,
  variableType,
  isDisabled,
  onAllowAnyChange,
}: {
  allowAny: boolean;
  variableType: ESQLVariableType;
  isDisabled: boolean;
  onAllowAnyChange: (allowAny: boolean) => void;
}) {
  return (
    <>
      <EuiSpacer size="m" />
      <EuiFormRow
        fullWidth
        helpText={
          isDisabled
            ? i18n.translate('esql.flyout.allowAny.unsupportedHelpText', {
                defaultMessage: 'Not supported where this variable is used in the query.',
              })
            : variableType === ESQLVariableType.FIELDS
              ? i18n.translate('esql.flyout.allowAny.fieldsHelpText', {
                  defaultMessage:
                    'With no selection, the variable is removed from the STATS ... BY grouping.',
                })
              : i18n.translate('esql.flyout.allowAny.valuesHelpText', {
                  defaultMessage:
                    'With no selection, conditions on the variable match everything. Works with ==, IN, MV_CONTAINS and MV_INTERSECTS in a WHERE command.',
                })
        }
      >
        <EuiSwitch
          compressed
          label={i18n.translate('esql.flyout.allowAny.label', {
            defaultMessage: 'Allow "Any"',
          })}
          checked={allowAny}
          disabled={isDisabled}
          onChange={(e) => onAllowAnyChange(e.target.checked)}
          data-test-subj="esqlControlAllowAny"
        />
      </EuiFormRow>
    </>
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
