/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { getAnyOperatorsText } from '@kbn/esql-language';
import { css } from '@emotion/react';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiRadioGroup,
  EuiSpacer,
  EuiSwitch,
  EuiLink,
  EuiText,
  EuiTextColor,
  useEuiTheme,
} from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ServiceDeps } from '../../../kibana_services';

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
        defaultMessage: 'Control label',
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

export function ControlSelectionType({
  singleSelect,
  onSelectionTypeChange,
}: {
  singleSelect: boolean;
  onSelectionTypeChange: (isSingleSelect: boolean) => void;
}) {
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
        helpText={
          singleSelect ? undefined : (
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
          )
        }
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
    </>
  );
}

export function AllowAny({
  allowAny,
  isDisabled,
  singleSelect,
  onAllowAnyChange,
}: {
  allowAny: boolean;
  isDisabled: boolean;
  singleSelect: boolean;
  onAllowAnyChange: (allowAny: boolean) => void;
}) {
  const {
    services: { docLinks },
  } = useKibana<ServiceDeps>();
  const operators = getAnyOperatorsText(!singleSelect);
  return (
    <>
      <EuiSpacer size="m" />
      <EuiFormRow
        fullWidth
        helpText={
          <span data-test-subj="esqlControlAllowAnyInfo">
            {singleSelect
              ? i18n.translate('esql.flyout.allowAny.singleHelpText', {
                  defaultMessage:
                    'Making selection optional requires using this variable with {operators} in a WHERE command.',
                  values: { operators },
                })
              : i18n.translate('esql.flyout.allowAny.multiHelpText', {
                  defaultMessage:
                    'Making selections optional requires using this variable with {operators} in a WHERE command.',
                  values: { operators },
                })}{' '}
            <EuiLink
              href={docLinks?.links.query.queryESQLAnyControls}
              target="_blank"
              data-test-subj="esqlControlAllowAnyDocsLink"
            >
              {i18n.translate('esql.flyout.allowAny.learnMore', {
                defaultMessage: 'Learn more',
              })}
            </EuiLink>
          </span>
        }
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiSwitch
              compressed
              label={
                singleSelect
                  ? i18n.translate('esql.flyout.allowAny.singleLabel', {
                      defaultMessage: 'Make selection optional',
                    })
                  : i18n.translate('esql.flyout.allowAny.multiLabel', {
                      defaultMessage: 'Make selections optional',
                    })
              }
              checked={allowAny}
              disabled={isDisabled}
              onChange={(e) => onAllowAnyChange(e.target.checked)}
              data-test-subj="esqlControlAllowAny"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIconTip
              type="info"
              color="subdued"
              content={i18n.translate('esql.flyout.allowAny.tooltip', {
                defaultMessage:
                  'When this is on, viewers can clear the control, and panels show all values instead of filtering by this variable.',
              })}
              iconProps={{ 'data-test-subj': 'esqlControlAllowAnyTooltip' }}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFormRow>
    </>
  );
}
