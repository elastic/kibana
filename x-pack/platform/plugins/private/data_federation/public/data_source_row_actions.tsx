/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React from 'react';
import { EuiButtonIcon, EuiFlexGroup, EuiToolTip } from '@elastic/eui';

import type { ResourceStateAction } from '../common';
import { mainTranslations } from './main_i18n';

const translations = mainTranslations.columns.dataSources;

export interface DataSourceRowActionsProps {
  isSupportedType: boolean;
  hasDataSets: boolean;
  isClosed: boolean;
  isUpdatingState: boolean;
  onEdit: () => void;
  onSetState: (action: ResourceStateAction) => void;
  onDelete: () => void;
}

/**
 * Inline edit, open/close, and delete buttons for a data source row. Rendered as one table
 * action because EUI collapses more than two row actions into a popover. The disabled
 * buttons are wrapped in a focusable span since EUI can't show a tooltip on a disabled
 * icon button (aria-disabled sets pointer-events: none, which blocks hover).
 */
export const DataSourceRowActions: FunctionComponent<DataSourceRowActionsProps> = ({
  isSupportedType,
  hasDataSets,
  isClosed,
  isUpdatingState,
  onEdit,
  onSetState,
  onDelete,
}) => (
  <EuiFlexGroup gutterSize="xs" responsive={false} wrap={false}>
    <EuiToolTip
      content={
        isSupportedType
          ? translations.editActionDescription
          : translations.editActionUnsupportedTypeDescription
      }
    >
      <span tabIndex={0}>
        <EuiButtonIcon
          aria-label={translations.editAction}
          iconType="pencil"
          isDisabled={!isSupportedType}
          onClick={onEdit}
          data-test-subj="dataSetsEditButton"
          data-telemetry-id="dataFederation-dataSources-editButton"
        />
      </span>
    </EuiToolTip>
    <EuiToolTip
      content={isClosed ? translations.openActionDescription : translations.closeActionDescription}
    >
      <span tabIndex={0}>
        <EuiButtonIcon
          aria-label={
            isClosed
              ? mainTranslations.columns.dataSets.openAction
              : mainTranslations.columns.dataSets.closeAction
          }
          iconType={isClosed ? 'eye' : 'eyeSlash'}
          isDisabled={isUpdatingState}
          onClick={() => onSetState(isClosed ? 'open' : 'close')}
          data-test-subj={isClosed ? 'dataSetsOpenIconButton' : 'dataSetsCloseIconButton'}
        />
      </span>
    </EuiToolTip>
    <EuiToolTip
      content={
        hasDataSets
          ? translations.deleteActionHasDataSetsDescription
          : translations.deleteActionDescription
      }
    >
      <span tabIndex={0}>
        <EuiButtonIcon
          aria-label={translations.deleteAction}
          iconType="trash"
          color="danger"
          isDisabled={hasDataSets}
          onClick={onDelete}
          data-test-subj="dataSetsDeleteIconButton"
          data-telemetry-id="dataFederation-dataSources-deleteButton"
        />
      </span>
    </EuiToolTip>
  </EuiFlexGroup>
);
