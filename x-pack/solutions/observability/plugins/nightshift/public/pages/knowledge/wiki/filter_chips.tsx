/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiButtonIcon, EuiToolTip, useEuiTheme, type IconType } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { FilterKey } from './facets';
import { useSourceResolver } from './sources';

/** What the flyout needs to turn a click on a value into a filter. */
export interface FilterActions {
  isActive: (key: FilterKey, value: string) => boolean;
  toggle: (key: FilterKey, value: string) => void;
}

/**
 * A value that doubles as a filter: click it and the wiki behind the flyout narrows to it (a pill
 * appears in the search bar); click again to undo. An optional second button opens the thing itself.
 */
export const FilterChip = ({
  label,
  icon,
  tooltip,
  active,
  onToggle,
  href,
  openLabel,
  testSubj,
}: {
  label: string;
  icon?: IconType;
  tooltip: string;
  active: boolean;
  onToggle: () => void;
  /** Where "open" goes, when the chip stands for something that can be opened. */
  href?: string;
  openLabel?: string;
  testSubj: string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <span
      className={css`
        display: inline-flex;
        align-items: center;
        max-inline-size: 100%;
      `}
    >
      <EuiToolTip
        content={
          <>
            <div>{label}</div>
            <div>{active ? tooltipUndo : tooltip}</div>
          </>
        }
        anchorProps={{
          className: css`
            display: inline-flex;
            min-inline-size: 0;
          `,
        }}
      >
        <EuiBadge
          color={active ? 'primary' : 'hollow'}
          iconType={icon}
          onClick={onToggle}
          onClickAriaLabel={`${tooltip}: ${label}`}
          data-test-subj={testSubj}
          aria-pressed={active}
          className={css`
            max-inline-size: 240px;
            ${active ? `font-weight: ${euiTheme.font.weight.semiBold};` : ''}
          `}
        >
          {label}
        </EuiBadge>
      </EuiToolTip>
      {href ? (
        <EuiButtonIcon
          iconType="symlink"
          size="xs"
          color="text"
          href={href}
          aria-label={openLabel ?? label}
          data-test-subj={`${testSubj}-open`}
        />
      ) : null}
    </span>
  );
};

const tooltipUndo = i18n.translate('xpack.nightshift.knowledge.chip.undo', {
  defaultMessage: 'Showing only these. Click to remove the filter',
});

/** A source by name and logo (a connector, Slack, the PagerDuty import or a person). */
export const SourceChip = ({ id, filters }: { id: string; filters: FilterActions }) => {
  const resolve = useSourceResolver();
  const source = resolve(id);
  return (
    <FilterChip
      label={source.name}
      icon={source.icon}
      tooltip={i18n.translate('xpack.nightshift.knowledge.chip.filterSource', {
        defaultMessage: 'Filter the wiki by this source',
      })}
      active={filters.isActive('source', id)}
      onToggle={() => filters.toggle('source', id)}
      testSubj={`nightshiftKnowledgeChip-source-${id}`}
    />
  );
};
