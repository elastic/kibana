/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
} from '@elastic/eui';

import {
  getDataSourceConnectionStatusColor,
  getMockDataSourceConnectionFailureReason,
  getMockDataSourceConnectionStatus,
  type DataSourceConnectionStatus,
} from './data_source_connection_status';
import { mainTranslations } from './main_i18n';

const POPOVER_WIDTH_PX = 320;

const SectionTitle: FunctionComponent<{ iconType: string; title: string }> = ({
  iconType,
  title,
}) => (
  <>
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={iconType} aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiTitle size="xxs">
          <h3>{title}</h3>
        </EuiTitle>
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiSpacer size="xs" />
  </>
);

export interface DataSourceConnectionStatusHealthProps {
  dataSourceName: string;
  /** A checked result, which takes precedence over the name-derived mock status. */
  status?: DataSourceConnectionStatus;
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
  onEdit,
  onRetry,
  'data-test-subj': dataTestSubj = 'dataSourceConnectionStatus',
}) => {
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [isTextOnly, setIsTextOnly] = useState(false);
  const status = checkedStatus ?? getMockDataSourceConnectionStatus(dataSourceName);
  const { connectionFailure, connectionStatusBroken, connectionStatusConnected } =
    mainTranslations.columns.dataSources;

  if (status === 'connected') {
    return (
      <EuiHealth color={getDataSourceConnectionStatusColor(status)} data-test-subj={dataTestSubj}>
        {connectionStatusConnected}
      </EuiHealth>
    );
  }

  const failureReason = getMockDataSourceConnectionFailureReason(dataSourceName);
  const closePopover = () => setIsPopoverOpen(false);

  return (
    <EuiPopover
      aria-label={connectionFailure.title}
      isOpen={isPopoverOpen}
      closePopover={closePopover}
      anchorPosition="downLeft"
      panelPaddingSize="m"
      button={
        <EuiHealth color={getDataSourceConnectionStatusColor(status)} data-test-subj={dataTestSubj}>
          <EuiLink
            color="text"
            onClick={() => setIsPopoverOpen((isOpen) => !isOpen)}
            data-test-subj={`${dataTestSubj}Button`}
          >
            {connectionStatusBroken}
          </EuiLink>
        </EuiHealth>
      }
    >
      <div css={{ inlineSize: POPOVER_WIDTH_PX }} data-test-subj={`${dataTestSubj}Popover`}>
        <EuiPopoverTitle>
          <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
            <EuiFlexItem grow={false}>{connectionFailure.title}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              {/* Prototype-only switch for comparing the two popover body styles. */}
              <EuiSwitch
                compressed
                label="v2"
                checked={isTextOnly}
                onChange={(event) => setIsTextOnly(event.target.checked)}
                data-test-subj={`${dataTestSubj}StyleSwitch`}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPopoverTitle>
        {isTextOnly ? (
          <>
            <SectionTitle iconType="reporter" title={connectionFailure.detectedLabel} />
            <EuiText size="s">
              <p>{connectionFailure.reasons[failureReason]}</p>
            </EuiText>
            <EuiSpacer size="l" />
            <SectionTitle iconType="wrench" title={connectionFailure.recommendationsLabel} />
            <EuiText size="s">
              <p>{connectionFailure.fixes[failureReason]}</p>
            </EuiText>
          </>
        ) : (
          <>
            <EuiText size="s">
              <p>{connectionFailure.reasons[failureReason]}</p>
            </EuiText>
            <EuiSpacer size="s" />
            <EuiCallOut
              announceOnMount
              size="s"
              color="primary"
              iconType="wrench"
              text={connectionFailure.fixes[failureReason]}
              data-test-subj={`${dataTestSubj}Fix`}
            />
          </>
        )}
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
  );
};
