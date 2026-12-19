/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiText } from '@elastic/eui';
import type { FieldSpec } from '@kbn/data-plugin/common';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { DataView } from '@kbn/data-views-plugin/public';
import { getFieldFormat } from '../utils/get_field_format';
import { getFlyoutFieldFormat, getRawFieldValue } from '../utils/get_flyout_field_format';
import type { EventFieldsData } from '../../../common/components/event_details/types';
import { OverflowField } from '../../../common/components/tables/helpers';
import { FLYOUT_TAB_ID } from '../../../common/lib/telemetry';
import { FormattedFieldValue } from '../../../timelines/components/timeline/body/renderers/formatted_field';
import { MESSAGE_FIELD_NAME } from '../../../timelines/components/timeline/body/renderers/constants';
import { isFlyoutLink } from '../utils/link_utils';
import type { OpenFlyoutLinkRenderer } from './open_flyout_link';
import { FlyoutFormattedValue } from './flyout_formatted_value';
import type { FlyoutType } from '../../../common/lib/telemetry';

export interface FieldValueCellProps {
  /**
   * Value used to create a unique identifier in children components
   */
  scopeId: string;
  /**
   * Datq retrieved from the row
   */
  data: EventFieldsData;
  /**
   * Id of the document
   */
  eventId: string;
  /**
   * Field retrieved from the BrowserField
   */
  fieldFromBrowserField?: Partial<FieldSpec>;
  /**
   * Id of the rule
   */
  ruleId: string;
  /**
   * Value of the link field if it exists. Allows to navigate to other pages like host, user, network...
   */
  getLinkValue?: (field: string) => string | null;
  /**
   * Values for the field, to render in the second column of the table
   */
  values: string[] | null | undefined;
  /**
   * The source document record, forwarded to the flyout link for entity resolution (new flyout).
   */
  hit?: DataTableRecord;
  /**
   * Optional wrapper that renders a preview link for supported field types (host, ip, rule).
   * When omitted, falls back to the `PreviewLink` preview panel.
   */
  renderFlyoutLink?: OpenFlyoutLinkRenderer;
  /**
   * Data view holding the field formatters to apply to the values
   */
  formatDataView?: DataView;
  /**
   * Type of the flyout
   */
  flyoutType: FlyoutType;
}

/**
 * Renders the value of a field in the second column of the table
 */
export const TableFieldValueCell = memo(
  ({
    scopeId,
    data,
    eventId,
    fieldFromBrowserField,
    ruleId,
    getLinkValue,
    values,
    hit,
    renderFlyoutLink: RenderFlyoutLink,
    formatDataView,
    flyoutType,
  }: FieldValueCellProps) => {
    if (values == null) {
      return null;
    }

    const isLink = isFlyoutLink({ field: data.field, ruleId, scopeId });
    const format =
      hit && data.field !== MESSAGE_FIELD_NAME
        ? getFlyoutFieldFormat(formatDataView, data.field, isLink)
        : undefined;

    return (
      <EuiFlexGroup
        data-test-subj={`event-field-${data.field}`}
        direction="column"
        gutterSize="xs"
        // keep leading/trailing whitespace of the value visible and selectable
        css={css`
          white-space: pre-wrap;
        `}
      >
        {values.map((value, i) => {
          let defaultContent: React.ReactNode;
          if (fieldFromBrowserField == null) {
            defaultContent = <EuiText size="xs">{value}</EuiText>;
          } else if (data.field === MESSAGE_FIELD_NAME) {
            defaultContent = <OverflowField value={value} />;
          } else if (isLink) {
            // New flyout: render the plain value; the `RenderFlyoutLink` wrapper below turns it
            // into a link that opens the relevant system flyout (host, ip, rule).
            defaultContent = <EuiText size="xs">{value}</EuiText>;
          } else {
            defaultContent = (
              <FormattedFieldValue
                contextId={`${scopeId}-${eventId}-${data.field}-${i}-${value}`}
                eventId={eventId}
                fieldFormat={getFieldFormat(data)}
                fieldName={data.field}
                fieldFromBrowserField={fieldFromBrowserField}
                fieldType={data.type}
                isAggregatable={fieldFromBrowserField.aggregatable}
                isObjectArray={data.isObjectArray}
                value={value}
                linkValue={getLinkValue && getLinkValue(data.field)}
                truncate={false}
              />
            );
          }

          const content =
            format && hit ? (
              <FlyoutFormattedValue
                fieldName={data.field}
                format={format}
                value={getRawFieldValue(hit.flattened, data.field, i, values)}
                hit={hit}
                dataView={formatDataView}
                tabId={FLYOUT_TAB_ID.TABLE}
                fallback={defaultContent}
                flyoutType={flyoutType}
              />
            ) : (
              defaultContent
            );

          return (
            <EuiFlexItem grow={false} key={`${i}-${value}`}>
              {RenderFlyoutLink ? (
                <RenderFlyoutLink field={data.field} value={value} hit={hit}>
                  {content}
                </RenderFlyoutLink>
              ) : (
                content
              )}
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    );
  }
);

TableFieldValueCell.displayName = 'TableFieldValueCell';
