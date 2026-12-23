/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import type { Node, NodeProps } from '@xyflow/react';
import { i18n } from '@kbn/i18n';

export interface JourneyColumnData extends Record<string, unknown> {
  columnId: string;
  /** The column of the step the journey is about. */
  isAnchor: boolean;
  title: string;
  /** The sessions that have a node in the column. */
  value: number;
  /** The sessions, formatted. */
  formattedValue: string;
}

export type JourneyColumnNodeType = Node<JourneyColumnData, 'journeyColumn'>;

/** The title of a column and its sessions, above its cards. */
export const JourneyColumnNode = memo(({ data }: NodeProps<JourneyColumnNodeType>) => {
  const { columnId, isAnchor, title, value, formattedValue } = data;
  const { euiTheme } = useEuiTheme();

  return (
    <div
      data-test-subj={`journeyChartColumn-${columnId}`}
      data-anchor={isAnchor}
      css={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        height: '100%',
        // The step the journey is about has a heavier line under it than the steps around it.
        borderBlockEnd: isAnchor
          ? `${euiTheme.border.width.thick} solid ${euiTheme.colors.borderStrongPrimary}`
          : euiTheme.border.thin,
        paddingInline: euiTheme.size.xs,
      }}
    >
      <EuiText
        size="s"
        css={{ color: isAnchor ? euiTheme.colors.textPrimary : euiTheme.colors.textHeading }}
      >
        <strong>{title}</strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.digitalExperience.journeyChart.columnSessions', {
          defaultMessage:
            '{count, plural, one {{formattedValue} session} other {{formattedValue} sessions}}',
          values: { count: value, formattedValue },
        })}
      </EuiText>
    </div>
  );
});

JourneyColumnNode.displayName = 'JourneyColumnNode';
