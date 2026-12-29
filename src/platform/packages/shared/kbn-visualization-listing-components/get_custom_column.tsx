/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
import { EuiBetaBadge, EuiIcon, EuiToolTip, useEuiMemoizedStyles } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { VisualizationListItem } from './types';
import { getVisualizationListingTableStyles } from './get_listing_styles';

const getBadge = (item: VisualizationListItem) => {
  if (item.stage === 'beta') {
    return (
      <EuiBetaBadge
        className="visListingTable__betaIcon"
        label="B"
        title={i18n.translate('visualizations.listing.betaTitle', {
          defaultMessage: 'Beta',
        })}
        tooltipContent={i18n.translate('visualizations.listing.betaTooltip', {
          defaultMessage:
            'This visualization is in beta and is subject to change. The design and code is less mature than official GA ' +
            'features and is being provided as-is with no warranties. Beta features are not subject to the support SLA of official GA ' +
            'features',
        })}
      />
    );
  } else if (item.stage === 'experimental') {
    return (
      <EuiBetaBadge
        className="visListingTable__experimentalIcon"
        label="E"
        title={i18n.translate('visualizations.listing.experimentalTitle', {
          defaultMessage: 'Technical preview',
        })}
        tooltipContent={i18n.translate('visualizations.listing.experimentalTooltip', {
          defaultMessage:
            'This functionality is in technical preview and may be changed or removed completely in a future release. Elastic will work to fix any issues, but features in technical preview are not subject to the support SLA of official GA features.',
        })}
      />
    );
  }
};

const renderItemTypeIcon = (item: VisualizationListItem) => {
  if (item.image) {
    return (
      <img className="visListingTable__typeImage" aria-hidden="true" alt="" src={item.image} />
    );
  }

  return (
    <EuiIcon
      className="visListingTable__typeIcon"
      aria-hidden="true"
      type={item.icon || 'empty'}
      size="m"
    />
  );
};

export const visualizationTypeColumnName = i18n.translate(
  'visualizations.listing.table.typeColumnName',
  { defaultMessage: 'Type' }
);

const renderVisualizationType = (record: VisualizationListItem) => {
  if (!record.error) {
    return (
      <span>
        {renderItemTypeIcon(record)}
        {record.typeTitle}
        {getBadge(record)}
      </span>
    );
  }

  if (!record.typeTitle) {
    return (
      <EuiToolTip position="left" content={record.error}>
        <span tabIndex={0}>
          <EuiIcon
            className="visListingTable__typeIcon"
            aria-hidden="true"
            color="warning"
            type="warning"
            size="m"
          />
          <FormattedMessage id="visualizations.listing.type.unknown" defaultMessage="Unknown" />
        </span>
      </EuiToolTip>
    );
  }

  return (
    <EuiToolTip position="left" content={record.error}>
      <span tabIndex={0}>
        <EuiIcon
          className="visListingTable__typeIcon"
          aria-hidden="true"
          color="danger"
          type="error"
          size="m"
        />
        <FormattedMessage id="visualizations.listing.type.error" defaultMessage="Error" />
      </span>
    </EuiToolTip>
  );
};

const getVisualizationTypeCellStyles = (theme: UseEuiTheme) =>
  css(getVisualizationListingTableStyles(theme), { whiteSpace: 'nowrap' });

export const VisualizationTypeCell = ({ item }: { item: VisualizationListItem }) => {
  const styles = useEuiMemoizedStyles(getVisualizationTypeCellStyles);
  return <span css={styles}>{renderVisualizationType(item)}</span>;
};

export const getCustomColumn = () => ({
  field: 'typeTitle',
  name: visualizationTypeColumnName,
  sortable: true,
  className: 'eui-textNoWrap',
  minWidth: '6em',
  width: '6em',
  maxWidth: '11em',
  render: (_field: string, record: VisualizationListItem) => renderVisualizationType(record),
});
