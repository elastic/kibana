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
import styled from 'styled-components';

import type { EndpointCardRenderProps } from './endpoint/endpoint_response_action';
import { EndpointResponseAction } from './endpoint/endpoint_response_action';
import { ResponseActionTypesEnum } from '../../../common/api/detection_engine/model/rule_response_actions';
import { OsqueryResponseAction } from './osquery/osquery_response_action';
import { getActionDetails } from './constants';
import { useReadDefaultValueOnForm } from './use_read_default_value_on_form';
import type { ArrayItem } from '../../shared_imports';

interface ResponseActionTypeFormProps {
  item: ArrayItem;
  /** Not read from the form data by path, see `ResponseActionsList`. */
  actionTypeId: string;
  onDeleteAction: (id: number) => void;
}

const StyledEuiAccordion = styled(EuiAccordion)`
  background: ${({ theme }) => theme.eui.euiColorLightestShade};

  .euiAccordion__buttonContent {
    padding: ${({ theme }) => theme.eui.euiSizeM};
  }
`;

interface ResponseActionCardProps {
  id: number;
  actionTypeId: string;
  /** Whether the user lacks the privileges to edit or delete the action */
  editDisabled: boolean;
  onDeleteAction: (id: number) => void;
  children: React.ReactNode;
}

const ResponseActionCard = ({
  id,
  actionTypeId,
  editDisabled,
  onDeleteAction,
  children,
}: ResponseActionCardProps) => {
  const [_isOpen, setIsOpen] = useState(true);

  const handleDelete = useCallback(() => {
    onDeleteAction(id);
  }, [id, onDeleteAction]);

  const renderButtonContent = useMemo(() => {
    const { logo, name } = getActionDetails(actionTypeId);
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
  }, [actionTypeId]);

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
      key={id}
      id={id.toString()}
      onToggle={setIsOpen}
      paddingSize="l"
      data-test-subj={`alertActionAccordion`}
      buttonContent={renderButtonContent}
      extraAction={renderExtraContent}
    >
      {children}
    </StyledEuiAccordion>
  );
};

const ResponseActionTypeFormComponent = ({
  item,
  actionTypeId,
  onDeleteAction,
}: ResponseActionTypeFormProps) => {
  const readDefaultValueOnForm = useReadDefaultValueOnForm(item);

  const renderEndpointCard = useCallback(
    ({ editDisabled, children }: EndpointCardRenderProps) => (
      <ResponseActionCard
        id={item.id}
        actionTypeId={actionTypeId}
        editDisabled={editDisabled}
        onDeleteAction={onDeleteAction}
      >
        {children}
      </ResponseActionCard>
    ),
    [actionTypeId, item.id, onDeleteAction]
  );

  if (actionTypeId === ResponseActionTypesEnum['.endpoint']) {
    // The permissions of the card depend on the selected command, which is only known to its field
    return (
      <EndpointResponseAction
        item={item}
        readDefaultValueOnForm={readDefaultValueOnForm}
        renderCard={renderEndpointCard}
      />
    );
  }

  return (
    <ResponseActionCard
      id={item.id}
      actionTypeId={actionTypeId}
      editDisabled={false}
      onDeleteAction={onDeleteAction}
    >
      {actionTypeId === ResponseActionTypesEnum['.osquery'] ? (
        <OsqueryResponseAction item={item} readDefaultValueOnForm={readDefaultValueOnForm} />
      ) : null}
    </ResponseActionCard>
  );
};

ResponseActionTypeFormComponent.displayName = 'ResponseActionTypeForm';

export const ResponseActionTypeForm = React.memo(ResponseActionTypeFormComponent);
