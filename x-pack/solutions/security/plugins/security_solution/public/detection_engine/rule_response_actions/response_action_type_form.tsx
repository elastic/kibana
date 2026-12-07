/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import React, { useState, useCallback, useMemo } from 'react';

import {
  EuiAccordion,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { get } from 'lodash';
import styled from 'styled-components';

import {
  type api_detection_engine_model_rule_response_actions_RuleResponseAction as RuleResponseAction,
  api_detection_engine_model_rule_response_actions_ResponseActionTypesEnum as ResponseActionTypesEnum,
} from '@kbn/security-solution-detection-common';
import { useCheckEndpointPermissions } from './endpoint/check_permissions';
import { EndpointResponseAction } from './endpoint/endpoint_response_action';

import { OsqueryResponseAction } from './osquery/osquery_response_action';
import { getActionDetails } from './constants';
import { useFormData } from '../../shared_imports';
import type { ArrayItem } from '../../shared_imports';

interface ResponseActionTypeFormProps {
  item: ArrayItem;
  onDeleteAction: (id: number) => void;
}

const StyledEuiAccordion = styled(EuiAccordion)`
  background: ${({ theme }) => theme.eui.euiColorLightestShade};

  .euiAccordion__buttonContent {
    padding: ${({ theme }) => theme.eui.euiSizeM};
  }
`;

const ResponseActionTypeFormComponent = ({ item, onDeleteAction }: ResponseActionTypeFormProps) => {
  const [_isOpen, setIsOpen] = useState(true);

  const [data] = useFormData();
  const action: RuleResponseAction = get(data, item.path);
  const editDisabled = useCheckEndpointPermissions(action) ?? false;

  const getResponseActionTypeForm = useMemo(() => {
    if (action?.actionTypeId === ResponseActionTypesEnum['.osquery']) {
      return <OsqueryResponseAction item={item} />;
    }
    if (action?.actionTypeId === ResponseActionTypesEnum['.endpoint']) {
      return <EndpointResponseAction item={item} editDisabled={editDisabled} />;
    }
    // Place for other ResponseActionTypes
    return null;
  }, [action?.actionTypeId, editDisabled, item]);

  const handleDelete = useCallback(() => {
    onDeleteAction(item.id);
  }, [item, onDeleteAction]);

  const renderButtonContent = useMemo(() => {
    const { logo, name } = getActionDetails(action?.actionTypeId);
    return (
      <EuiFlexGroup gutterSize="s" alignItems="center">
        <EuiFlexItem grow={false}>
          <EuiIcon type={logo} size="m" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText>{name}</EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }, [action?.actionTypeId]);

  const renderExtraContent = useMemo(() => {
    return (
      <EuiToolTip
        content={i18n.translate(
          'xpack.securitySolution.actionTypeForm.accordion.deleteIconAriaLabel',
          {
            defaultMessage: 'Delete',
          }
        )}
        disableScreenReaderOutput
      >
        <EuiButtonIcon
          data-test-subj="remove-response-action"
          iconType="minusCircle"
          color="danger"
          className="actAccordionActionForm__extraAction"
          aria-label={i18n.translate(
            'xpack.securitySolution.actionTypeForm.accordion.deleteIconAriaLabel',
            {
              defaultMessage: 'Delete',
            }
          )}
          disabled={editDisabled}
          onClick={handleDelete}
        />
      </EuiToolTip>
    );
  }, [editDisabled, handleDelete]);

  return (
    <StyledEuiAccordion
      initialIsOpen={true}
      key={item.id}
      id={item.id.toString()}
      onToggle={setIsOpen}
      paddingSize="l"
      data-test-subj={`alertActionAccordion`}
      buttonContent={renderButtonContent}
      extraAction={renderExtraContent}
    >
      {getResponseActionTypeForm}
    </StyledEuiAccordion>
  );
};

ResponseActionTypeFormComponent.displayName = 'ResponseActionTypeForm';

export const ResponseActionTypeForm = React.memo(ResponseActionTypeFormComponent);
