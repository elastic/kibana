/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* eslint-disable complexity */

import type { EuiButtonEmpty, EuiButtonIcon } from '@elastic/eui';
import { EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { isEmpty, isNumber } from 'lodash/fp';
import React from 'react';
import { css } from '@emotion/react';
import type { FieldSpec } from '@kbn/data-plugin/common';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';
import type { TimelineNonEcsData } from '@kbn/securitysolution-timeline-common';

import {
  field_maps_field_names_ALERT_HOST_CRITICALITY as ALERT_HOST_CRITICALITY,
  field_maps_field_names_ALERT_SERVICE_CRITICALITY as ALERT_SERVICE_CRITICALITY,
  field_maps_field_names_ALERT_USER_CRITICALITY as ALERT_USER_CRITICALITY,
} from '@kbn/security-solution-detection-common';
import { EntityTypeToIdentifierField } from '@kbn/security-solution-entity-analytics-common';
import { getAgentTypeForAgentIdField } from '../../../../../common/lib/endpoint/utils/get_agent_type_for_agent_id_field';
import { AgentStatus } from '../../../../../common/components/endpoint/agents/agent_status';
import { INDICATOR_REFERENCE } from '../../../../../../common/cti/constants';
import { Bytes, BYTES_FORMAT } from './bytes';
import { Duration, EVENT_DURATION_FIELD_NAME } from '../../../duration';
import { getOrEmptyTagFromValue } from '../../../../../common/components/empty_value';
import { FormattedDate } from '../../../../../common/components/formatted_date';
import { FormattedIp } from '../../../formatted_ip';
import { Port } from '../../../../../explore/network/components/port';
import { PORT_NAMES } from '../../../../../explore/network/components/port/helpers';
import { TruncatableText } from '../../../../../common/components/truncatable_text';
import {
  AGENT_STATUS_FIELD_NAME,
  DATE_FIELD_TYPE,
  EVENT_MODULE_FIELD_NAME,
  EVENT_URL_FIELD_NAME,
  GEO_FIELD_TYPE,
  IP_FIELD_TYPE,
  REFERENCE_URL_FIELD_NAME,
  RULE_REFERENCE_FIELD_NAME,
  SIGNAL_RULE_NAME_FIELD_NAME,
  SIGNAL_STATUS_FIELD_NAME,
} from './constants';
import { renderEventModule, RenderRuleName, renderUrl } from './formatted_field_helpers';
import type { FlyoutOrigin } from '../../../../../common/lib/telemetry';
import { RuleStatus } from './rule_status';
import { HostName } from './host_name';
import { UserName } from './user_name';
import { AssetCriticalityLevel } from './asset_criticality_level';
import { ServiceName } from './service_name';

// Offset top-aligned tooltips so that cell actions are more visible
const dataGridToolTipOffset = css`
  &[data-position='top'] {
    margin-block-start: -8px;
  }
`;

const FormattedFieldValueComponent: React.FC<{
  asPlainText?: boolean;
  /** `Component` is only used with `EuiDataGrid`; the grid keeps a reference to `Component` for show / hide functionality */
  Component?: typeof EuiButtonEmpty | typeof EuiButtonIcon;
  contextId: string;
  eventId?: string;
  isAggregatable?: boolean;
  isObjectArray?: boolean;
  isUnifiedDataTable?: boolean;
  fieldFormat?: string;
  fieldFromBrowserField?: Partial<FieldSpec>;
  fieldName: string;
  fieldType?: string;
  isButton?: boolean;
  onClick?: () => void;
  onClickAriaLabel?: string;
  title?: string;
  truncate?: boolean;
  value: string | number | undefined | null;
  linkValue?: string | null | undefined;
  data?: TimelineNonEcsData[];
  /**
   * Which UI surface this is rendered in, for telemetry on fields that open a flyout (e.g. rule
   * name). Forwarded to `RenderRuleName`; defaults to `table_field_link` there.
   */
  origin?: FlyoutOrigin;
}> = ({
  asPlainText,
  Component,
  contextId,
  eventId,
  fieldFormat,
  isAggregatable = false,
  isUnifiedDataTable,
  fieldName,
  fieldType = '',
  fieldFromBrowserField,
  isButton,
  isObjectArray = false,
  onClick,
  onClickAriaLabel,
  title,
  truncate = true,
  value,
  linkValue,
  data,
  origin,
}) => {
  const euidApi = useEntityStoreEuidApi();

  if (isObjectArray || asPlainText) {
    return <span data-test-subj={`formatted-field-${fieldName}`}>{value}</span>;
  } else if (fieldType === IP_FIELD_TYPE) {
    return (
      <FormattedIp
        Component={Component}
        fieldName={fieldName}
        isButton={isButton}
        value={!isNumber(value) ? value : String(value)}
        onClick={onClick}
        title={title}
      />
    );
  } else if (fieldType === GEO_FIELD_TYPE) {
    return <>{value}</>;
  } else if (fieldType === DATE_FIELD_TYPE) {
    const classNames = truncate ? 'eui-textTruncate' : undefined;
    const date = (
      <FormattedDate
        className={classNames}
        fieldName={fieldName}
        value={value}
        tooltipProps={
          isUnifiedDataTable ? undefined : { position: 'bottom', css: dataGridToolTipOffset }
        }
      />
    );
    if (isUnifiedDataTable) return date;
    return date;
  } else if (PORT_NAMES.some((portName) => fieldName === portName)) {
    return <Port Component={Component} title={title} value={`${value}`} />;
  } else if (fieldName === EVENT_DURATION_FIELD_NAME) {
    return <Duration fieldName={fieldName} value={`${value}`} />;
  } else if (fieldName === EntityTypeToIdentifierField.host) {
    const entityId =
      data && euidApi?.euid
        ? euidApi.euid.getEuidFromTimelineNonEcsData(
            euidApi.getBuiltInEntityDefinition('host'),
            data
          )
        : undefined;
    return (
      <HostName
        Component={Component}
        isButton={isButton}
        onClick={onClick}
        title={title}
        value={value}
        entityId={entityId}
      />
    );
  } else if (fieldName === EntityTypeToIdentifierField.user) {
    const entityId =
      data && euidApi?.euid
        ? euidApi.euid.getEuidFromTimelineNonEcsData(
            euidApi.getBuiltInEntityDefinition('user'),
            data
          )
        : undefined;
    return (
      <UserName
        Component={Component}
        isButton={isButton}
        onClick={onClick}
        title={title}
        value={value}
        entityId={entityId}
      />
    );
  } else if (fieldName === EntityTypeToIdentifierField.service) {
    const entityId =
      data && euidApi?.euid
        ? euidApi.euid.getEuidFromTimelineNonEcsData(
            euidApi.getBuiltInEntityDefinition('service'),
            data
          )
        : undefined;
    return (
      <ServiceName
        Component={Component}
        contextId={contextId}
        isButton={isButton}
        onClick={onClick}
        title={title}
        value={value}
        entityId={entityId}
      />
    );
  } else if (fieldFormat === BYTES_FORMAT) {
    return <Bytes value={`${value}`} />;
  } else if (fieldName === SIGNAL_RULE_NAME_FIELD_NAME) {
    return (
      <RenderRuleName
        Component={Component}
        fieldName={fieldName}
        isButton={isButton}
        onClick={onClick}
        linkValue={linkValue}
        title={title}
        truncate={truncate}
        value={value}
        origin={origin}
      />
    );
  } else if (fieldName === EVENT_MODULE_FIELD_NAME) {
    return renderEventModule({
      linkValue,
      truncate,
      value,
    });
  } else if (fieldName === SIGNAL_STATUS_FIELD_NAME) {
    return (
      <RuleStatus
        value={value}
        onClick={onClick}
        onClickAriaLabel={onClickAriaLabel}
        iconType={isButton ? 'chevronSingleDown' : undefined}
        iconSide={isButton ? 'right' : undefined}
      />
    );
  } else if (
    fieldName === ALERT_HOST_CRITICALITY ||
    fieldName === ALERT_USER_CRITICALITY ||
    fieldName === ALERT_SERVICE_CRITICALITY
  ) {
    return <AssetCriticalityLevel value={value} />;
  } else if (fieldName === AGENT_STATUS_FIELD_NAME) {
    return (
      <AgentStatus
        agentId={String(value ?? '')}
        agentType={getAgentTypeForAgentIdField(fieldFromBrowserField?.name ?? '')}
        data-test-subj="endpointHostAgentStatus"
      />
    );
  } else if (
    [
      RULE_REFERENCE_FIELD_NAME,
      REFERENCE_URL_FIELD_NAME,
      EVENT_URL_FIELD_NAME,
      INDICATOR_REFERENCE,
    ].includes(fieldName)
  ) {
    return renderUrl({
      Component,
      truncate,
      title,
      value,
    });
  } else {
    return truncate && !isEmpty(value) ? (
      <TruncatableText data-test-subj="truncatable-message">
        <EuiToolTip
          data-test-subj="message-tool-tip"
          position="bottom"
          css={dataGridToolTipOffset}
          content={
            <EuiFlexGroup direction="column" gutterSize="none">
              <EuiFlexItem grow={false}>
                <span>{fieldName}</span>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <span>{value}</span>
              </EuiFlexItem>
            </EuiFlexGroup>
          }
        >
          <span tabIndex={0} data-test-subj={`formatted-field-${fieldName}`}>
            {value}
          </span>
        </EuiToolTip>
      </TruncatableText>
    ) : (
      <span data-test-subj={`formatted-field-${fieldName}`}>{getOrEmptyTagFromValue(value)}</span>
    );
  }
};

export const FormattedFieldValue = React.memo(FormattedFieldValueComponent);
