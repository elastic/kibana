/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useState } from 'react';
import moment from 'moment';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';

import {
  getDataSourceConnectionStatusColor,
  getMockDataSourceConnectionCheckedAt,
  getMockDataSourceConnectionFailureReason,
  getMockDataSourceConnectionStatus,
  type DataSourceConnectionStatus,
} from './data_source_connection_status';
import { mainTranslations } from './main_i18n';

const POPOVER_WIDTH_PX = 320;

export interface DataSourceConnectionStatusHealthProps {
  dataSourceName: string;
  /** A checked result, which takes precedence over the name-derived mock status. */
  status?: DataSourceConnectionStatus;
  /** When the connection was last checked (epoch ms); defaults to a mock derived from the name. */
  checkedAt?: number;
  /** Opens the data source for editing, from the popover shown when it is disconnected. */
  onEdit?: () => void;
  /** Re-checks the connection, from the popover shown when it is disconnected. */
  onRetry?: () => void;
  'data-test-subj'?: string;
}

export const DataSourceConnectionStatusHealth: FunctionComponent<
  DataSourceConnectionStatusHealthProps
> = ({
  dataSourceName,
  status: checkedStatus,
  checkedAt,
  onEdit,
  onRetry,
  'data-test-subj': dataTestSubj = 'dataSourceConnectionStatus',
}) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const status = checkedStatus ?? getMockDataSourceConnectionStatus(dataSourceName);
  const {
    connectionFailure,
    connectionLastUpdated,
    connectionStatusBroken,
    connectionStatusConnected,
  } = mainTranslations.columns.dataSources;

  const checkedAtMoment = moment(checkedAt ?? getMockDataSourceConnectionCheckedAt(dataSourceName));
  const lastUpdatedTooltip = (
    <span data-test-subj={`${dataTestSubj}LastUpdated`}>
      {connectionLastUpdated(checkedAtMoment.fromNow())}
    </span>
  );

  if (status === 'connected') {
    return (
      <EuiToolTip content={lastUpdatedTooltip}>
        <EuiHealth
          color={getDataSourceConnectionStatusColor(status)}
          tabIndex={0}
          data-test-subj={dataTestSubj}
        >
          {connectionStatusConnected}
        </EuiHealth>
      </EuiToolTip>
    );
  }

  const failureReason = getMockDataSourceConnectionFailureReason(dataSourceName);
  const closePopover = () => setIsPopoverOpen(false);

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        <EuiToolTip content={lastUpdatedTooltip}>
          <EuiHealth
            color={getDataSourceConnectionStatusColor(status)}
            tabIndex={0}
            data-test-subj={dataTestSubj}
          >
            {connectionStatusBroken}
          </EuiHealth>
        </EuiToolTip>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiPopover
          aria-label={connectionFailure.title}
          isOpen={isPopoverOpen}
          closePopover={closePopover}
          anchorPosition="downLeft"
          panelPaddingSize="m"
          button={
            <EuiToolTip content={connectionFailure.title} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="warning"
                color="text"
                size="xs"
                aria-label={connectionFailure.title}
                aria-expanded={isPopoverOpen}
                aria-haspopup="dialog"
                onClick={() => setIsPopoverOpen((isOpen) => !isOpen)}
                data-test-subj={`${dataTestSubj}Button`}
              />
            </EuiToolTip>
          }
        >
          <div css={{ inlineSize: POPOVER_WIDTH_PX }} data-test-subj={`${dataTestSubj}Popover`}>
            <EuiPopoverTitle>{connectionFailure.issueTitles[failureReason]}</EuiPopoverTitle>
            <EuiText size="s">
              <p data-test-subj={`${dataTestSubj}Solution`}>
                {connectionFailure.solutions[failureReason]}
              </p>
            </EuiText>
            <EuiPopoverFooter>
              <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" responsive={false}>
                {onRetry && (
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      color="text"
                      size="s"
                      iconType="refresh"
                      onClick={() => {
                        closePopover();
                        onRetry();
                      }}
                      data-test-subj={`${dataTestSubj}RetryButton`}
                    >
                      {connectionFailure.retryButton}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                )}
                {onEdit && (
                  <EuiFlexItem grow={false}>
                    <EuiButton
                      color="text"
                      size="s"
                      iconType="pencil"
                      onClick={() => {
                        closePopover();
                        onEdit();
                      }}
                      data-test-subj={`${dataTestSubj}EditButton`}
                    >
                      {connectionFailure.editButton}
                    </EuiButton>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiPopoverFooter>
          </div>
        </EuiPopover>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
