/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { FormattedDate } from '@kbn/i18n-react';
import { useKibanaTimeZone } from '../../../hooks/use_kibana_time_zone';
import { EM_DASH } from '../translations';
import type { TrailDetailCell } from './trail_node_content';
import { NODE_DETAIL_ROW_HEIGHT, NODE_NOTE_HEIGHT } from './trail_node_layout';

interface DetailCellViewProps {
  cell: TrailDetailCell;
}

/** A date-time value as a short, readable date and time in the Kibana time zone; text if it is no date. */
const DateTimeValue: React.FC<{ value: string }> = ({ value }) => {
  const timeZone = useKibanaTimeZone();

  return Number.isNaN(Date.parse(value)) ? (
    <>{value}</>
  ) : (
    <FormattedDate
      value={value}
      month="short"
      day="2-digit"
      hour="2-digit"
      minute="2-digit"
      timeZone={timeZone}
    />
  );
};

const DetailCellView: React.FC<DetailCellViewProps> = ({
  cell: { key, label, value, title, format, hint },
}) => {
  const { euiTheme } = useEuiTheme();

  return (
    <div
      data-test-subj={`trailNodeDetail-${key}`}
      css={css`
        display: flex;
        flex-direction: column;
        padding: ${euiTheme.size.m};
        gap: ${euiTheme.size.xxs};
        min-width: 0;
        overflow: hidden;
        align-self: flex-start;
        line-height: ${euiTheme.size.base};
      `}
    >
      <EuiText
        size="xs"
        css={css`
          display: flex;
          align-items: baseline;
          gap: ${euiTheme.size.xs};
          line-height: ${euiTheme.size.base};
          white-space: nowrap;
        `}
      >
        <strong>{label}</strong>
        {hint ? (
          <span
            data-test-subj="trailNodeDetailHint"
            title={hint.description}
            css={css`
              min-width: 0;
              overflow: hidden;
              text-overflow: ellipsis;
              color: ${euiTheme.colors.textWarning};
            `}
          >
            {hint.text}
          </span>
        ) : null}
      </EuiText>
      <EuiText
        size="xs"
        data-test-subj="trailNodeDetailValue"
        title={title ?? value}
        css={css`
          line-height: ${euiTheme.size.base};
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          ${value === undefined ? `font-weight: ${euiTheme.font.weight.semiBold};` : ''}
        `}
      >
        {value === undefined ? (
          EM_DASH
        ) : format === 'dateTime' ? (
          <DateTimeValue value={value} />
        ) : (
          value
        )}
      </EuiText>
    </div>
  );
};

/** One note under the details grid: a short, truncated line with the full text in a native tooltip. */
const TrailCardLine: React.FC<{ text: string; testSubj?: string }> = ({ text, testSubj }) => (
  <EuiText
    size="xs"
    color="subdued"
    data-test-subj={testSubj}
    title={text}
    css={css`
      box-sizing: border-box;
      height: ${NODE_NOTE_HEIGHT}px;
      padding: 4px 12px;
      line-height: 16px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    `}
  >
    {text}
  </EuiText>
);

interface TrailDetailsGridProps {
  details: readonly TrailDetailCell[];
  notes: readonly string[];
}

/** The two-column grid of label and value cells, then the note lines, each under a top border. */
export const TrailDetailsGrid: React.FC<TrailDetailsGridProps> = ({ details, notes }) => {
  const { euiTheme } = useEuiTheme();
  const sectionCss = css`
    flex-shrink: 0;
    border-top: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBasePlain};
  `;

  return (
    <>
      {details.length > 0 ? (
        <div
          data-test-subj="trailNodeDetails"
          css={css`
            ${sectionCss}
            display: grid;
            grid-template-columns: 1fr 1fr;
            grid-auto-rows: ${NODE_DETAIL_ROW_HEIGHT}px;
          `}
        >
          {details.map((cell) => (
            <DetailCellView key={cell.key} cell={cell} />
          ))}
        </div>
      ) : null}
      {notes.length > 0 ? (
        <div data-test-subj="trailNodeNotes" css={sectionCss}>
          {notes.map((note) => (
            <TrailCardLine key={note} text={note} testSubj="trailNodeNote" />
          ))}
        </div>
      ) : null}
    </>
  );
};
