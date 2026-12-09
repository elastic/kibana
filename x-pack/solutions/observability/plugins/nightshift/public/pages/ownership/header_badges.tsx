/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiText, EuiToolTip } from '@elastic/eui';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import moment from 'moment';
import React from 'react';
import { useSourceResolver } from '../knowledge/wiki/sources';

/**
 * The row under an object flyout's title, in the flyout template's header-badge style: small
 * hollow badges (state, confidence, sources), then when it last changed in small muted text.
 */

/**
 * A small hollow badge under the title, as the flyout template's header badges look: an icon (a
 * name, or a node such as the confidence bars) and a short word, with the detail on hover.
 */
export const HeaderBadge = ({
  iconType,
  icon,
  label,
  tooltip,
  tooltipTitle,
  testSubject,
  ...data
}: {
  iconType?: string;
  /** In place of `iconType`, a node. */
  icon?: React.ReactNode;
  label?: React.ReactNode;
  tooltip?: React.ReactNode;
  tooltipTitle?: React.ReactNode;
  testSubject?: string;
  [dataAttribute: `data-${string}`]: string | undefined;
}) => {
  const badge = (
    <EuiBadge
      color="hollow"
      iconType={icon ? undefined : iconType}
      // A tooltip opens on focus, so a badge that has one is a tab stop.
      tabIndex={tooltip ? 0 : undefined}
      data-test-subj={testSubject}
      {...data}
    >
      {icon ? (
        <span css={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {icon}
          {label}
        </span>
      ) : (
        label
      )}
    </EuiBadge>
  );
  return tooltip ? (
    <EuiToolTip content={tooltip} title={tooltipTitle}>
      {badge}
    </EuiToolTip>
  ) : (
    badge
  );
};

const MAX_SOURCE_BADGES = 3;

/** The sources as icon-only badges, named on hover: three, then "+N" naming the rest. */
export const HeaderSources = ({ sources }: { sources: string[] }) => {
  const resolve = useSourceResolver();
  const shown = sources.length > MAX_SOURCE_BADGES ? MAX_SOURCE_BADGES - 1 : sources.length;
  const rest = sources.slice(shown);
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      {sources.slice(0, shown).map((id) => {
        const source = resolve(id);
        return (
          <EuiFlexItem grow={false} key={id}>
            <EuiToolTip content={source.name} disableScreenReaderOutput>
              <EuiBadge
                color="hollow"
                iconType={source.icon}
                tabIndex={0}
                aria-label={source.name}
                data-test-subj={`nightshiftHeaderSource-${id}`}
              />
            </EuiToolTip>
          </EuiFlexItem>
        );
      })}
      {rest.length > 0 ? (
        <EuiFlexItem grow={false}>
          <HeaderBadge
            label={`+${rest.length}`}
            tooltip={rest.map((id) => resolve(id).name).join(', ')}
            testSubject="nightshiftHeaderSourcesMore"
          />
        </EuiFlexItem>
      ) : null}
    </EuiFlexGroup>
  );
};

/** "Updated 2 hours ago", small and muted at the end of the row, with the exact time on hover. */
export const HeaderUpdated = ({ value }: { value: string }) => (
  <EuiToolTip content={moment(value).format('LLL')}>
    <EuiText size="xs" color="subdued" component="span" tabIndex={0}>
      <FormattedMessage
        id="xpack.nightshift.objectFlyout.updatedAgo"
        defaultMessage="Updated {when}"
        values={{ when: <FormattedRelative value={value} /> }}
      />
    </EuiText>
  </EuiToolTip>
);
