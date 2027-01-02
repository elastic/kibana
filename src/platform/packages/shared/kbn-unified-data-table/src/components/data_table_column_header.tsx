/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import type { CSSObject } from '@emotion/react';
import { css } from '@emotion/react';
import { EuiIconTip, EuiToolTip, useEuiTheme } from '@elastic/eui';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/common';
import { FieldIcon, getFieldIconProps, getFieldIconType, getFieldTypeName } from '@kbn/field-utils';
import { columnToFieldBase } from '@kbn/data-source';
import { isNestedFieldParent } from '@kbn/discover-utils';
import { i18n } from '@kbn/i18n';
import type { DataSource } from '@kbn/data-source';
import ColumnHeaderTruncateContainer from './column_header_truncate_container';

interface DataTableColumnHeaderProps {
  dataView: DataView;
  columnName: string | null;
  columnDisplayName: string;
  dataSource?: DataSource;
  headerRowHeight?: number;
  showColumnTokens?: boolean;
  showColumnTokenTooltips?: boolean;
}

export const DataTableColumnHeader: React.FC<DataTableColumnHeaderProps> = ({
  columnDisplayName,
  showColumnTokens,
  showColumnTokenTooltips,
  columnName,
  dataSource,
  dataView,
  headerRowHeight,
}) => {
  return (
    <ColumnHeaderTruncateContainer headerRowHeight={headerRowHeight}>
      {showColumnTokens && (
        <DataTableColumnToken
          columnName={columnName}
          dataSource={dataSource}
          dataView={dataView}
          showTooltip={showColumnTokenTooltips}
        />
      )}
      <DataTableColumnTitle columnDisplayName={columnDisplayName} />
    </ColumnHeaderTruncateContainer>
  );
};

const DataTableColumnToken: React.FC<
  Pick<DataTableColumnHeaderProps, 'columnName' | 'dataSource' | 'dataView'> & {
    showTooltip?: boolean;
  }
> = (props) => {
  const { euiTheme } = useEuiTheme();
  const { columnName, dataSource, dataView, showTooltip } = props;
  const columnToken = useMemo(
    () => getRenderedToken({ columnName, dataSource, dataView }),
    [columnName, dataSource, dataView]
  );

  if (!columnToken) return null;

  return (
    <span css={{ paddingRight: euiTheme.size.xs }}>
      {showTooltip ? (
        <EuiToolTip content={columnToken.typeLabel} disableScreenReaderOutput>
          {columnToken.element}
        </EuiToolTip>
      ) : (
        columnToken.element
      )}
    </span>
  );
};

const DataTableColumnTitle: React.FC<Pick<DataTableColumnHeaderProps, 'columnDisplayName'>> = ({
  columnDisplayName,
}) => {
  return <span data-test-subj="unifiedDataTableColumnTitle">{columnDisplayName}</span>;
};

const fieldIconCss: CSSObject = { verticalAlign: 'bottom' };

function getRenderedToken({
  dataView,
  columnName,
  dataSource,
}: Pick<DataTableColumnHeaderProps, 'dataView' | 'columnName' | 'dataSource'>): {
  element: React.ReactElement;
  typeLabel: string;
} | null {
  if (!columnName || columnName === '_source') {
    return null;
  }

  // for text-based searches
  if (dataSource?.kind === 'esql') {
    const column = dataSource.getColumn(columnName);
    const columnIconType = column && getFieldIconType(columnToFieldBase(column));
    return columnIconType && columnIconType !== 'unknown' // renders an icon or nothing
      ? {
          element: <FieldIcon type={columnIconType} css={fieldIconCss} />,
          typeLabel: getFieldTypeName(columnIconType),
        }
      : null;
  }

  const dataViewField = dataView.getFieldByName(columnName);

  if (dataViewField) {
    const iconProps = getFieldIconProps(dataViewField);
    return {
      element: <FieldIcon {...iconProps} css={fieldIconCss} />,
      typeLabel: getFieldTypeName(iconProps.type),
    };
  }

  if (isNestedFieldParent(columnName, dataView)) {
    return {
      element: <FieldIcon type="nested" css={fieldIconCss} />,
      typeLabel: getFieldTypeName('nested'),
    };
  }

  return null;
}

export const DataTableTimeColumnHeader = ({
  dataView,
  dataViewField,
  headerRowHeight = 1,
  columnLabel,
}: {
  dataView: DataView;
  dataViewField?: DataViewField;
  headerRowHeight?: number;
  columnLabel?: string;
}) => {
  const timeFieldName = columnLabel || (dataViewField?.customLabel ?? dataView.timeFieldName);
  const primaryTimeAriaLabel = i18n.translate(
    'unifiedDataTable.tableHeader.timeFieldIconTooltipAriaLabel',
    {
      defaultMessage: '{timeFieldName} - this field represents the time that events occurred.',
      values: { timeFieldName },
    }
  );
  const primaryTimeTooltip = i18n.translate('unifiedDataTable.tableHeader.timeFieldIconTooltip', {
    defaultMessage: 'This field represents the time that events occurred.',
  });

  return (
    <div
      aria-label={primaryTimeAriaLabel}
      css={css`
        text-align: left;
      `}
    >
      <ColumnHeaderTruncateContainer headerRowHeight={headerRowHeight}>
        {timeFieldName} <EuiIconTip type="clock" content={primaryTimeTooltip} />
      </ColumnHeaderTruncateContainer>
    </div>
  );
};

export const DataTableScoreColumnHeader = ({
  isSorted,
  showColumnTokens,
  columnName,
  dataSource,
  dataView,
  headerRowHeight,
  columnDisplayName,
}: DataTableColumnHeaderProps & { isSorted?: boolean }) => {
  const tooltipContent = i18n.translate('unifiedDataTable.tableHeader.scoreFieldIconTooltip', {
    defaultMessage: 'In order to retrieve values for _score, you must sort by it.',
  });
  const { euiTheme } = useEuiTheme();

  return (
    <ColumnHeaderTruncateContainer headerRowHeight={headerRowHeight}>
      {showColumnTokens && isSorted && (
        <DataTableColumnToken columnName={columnName} dataSource={dataSource} dataView={dataView} />
      )}
      {!isSorted && (
        <span css={{ paddingRight: euiTheme.size.xs }}>
          <EuiIconTip
            content={tooltipContent}
            color="warning"
            size="s"
            type="warning"
            position="left"
          />
        </span>
      )}
      <DataTableColumnTitle columnDisplayName={columnDisplayName} />
    </ColumnHeaderTruncateContainer>
  );
};
