/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import moment from 'moment';
import React from 'react';
import { wikiFilterPath } from '../../common/ownership_urls';
import { useInAppClick } from '../../components/ui/service_link';
import { useKibana } from '../../hooks/use_kibana';
import { useSourceResolver } from '../knowledge/wiki/sources';
import type { KnowledgeFilter } from './knowledge_card';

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
  dashed,
  ...data
}: {
  /** A dashed outline: the record is discovered, not confirmed. */
  dashed?: boolean;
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
      css={dashed ? { borderStyle: 'dashed' } : undefined}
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

/**
 * The sources as icon-only badges, named on hover: three, then "+N" naming the rest. With the
 * team or service they belong to, each opens the wiki graph narrowed to what that source says
 * about it.
 */
export const HeaderSources = ({
  sources,
  about,
  onSelect,
}: {
  sources: string[];
  about?: { filter: KnowledgeFilter; name: string };
  /** Opens the object's Evidence tab filtered to this source; without it the badge opens the wiki. */
  onSelect?: (sourceId: string) => void;
}) => {
  const resolve = useSourceResolver();
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const shown = sources.length > MAX_SOURCE_BADGES ? MAX_SOURCE_BADGES - 1 : sources.length;
  const rest = sources.slice(shown);
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      {sources.slice(0, shown).map((id) => {
        const source = resolve(id);
        const href = about
          ? application.getUrlForApp(NIGHTSHIFT_APP_ID, {
              path: wikiFilterPath(about.filter, undefined, undefined, {
                graph: true,
                open: true,
                source: id,
              }),
            })
          : undefined;
        const hover = onSelect
          ? i18n.translate('xpack.nightshift.objectFlyout.sourceEvidence', {
              defaultMessage: 'Show evidence from {source}',
              values: { source: source.name },
            })
          : about
            ? i18n.translate('xpack.nightshift.objectFlyout.sourceAbout', {
                defaultMessage: 'Show what {source} says about {name} in the wiki',
                values: { source: source.name, name: about.name },
              })
            : source.name;
        return (
          <EuiFlexItem grow={false} key={id}>
            <EuiToolTip content={hover} disableScreenReaderOutput>
              {onSelect || href ? (
                <EuiBadge
                  color="hollow"
                  iconType={source.icon}
                  tabIndex={0}
                  aria-label={hover}
                  onClick={onSelect ? () => onSelect(id) : inAppClick(href as string)}
                  onClickAriaLabel={hover}
                  data-test-subj={`nightshiftHeaderSource-${id}`}
                />
              ) : (
                <EuiBadge
                  color="hollow"
                  iconType={source.icon}
                  tabIndex={0}
                  aria-label={hover}
                  data-test-subj={`nightshiftHeaderSource-${id}`}
                />
              )}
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

/**
 * A document icon and the count of wiki entries about a team or service (from
 * `useKnowledgeEntryCount`). It opens them in the wiki; the hover says so. Hidden when there are
 * none, so the header row has no empty item.
 */
export const HeaderWikiLink = ({
  filter,
  name,
  count,
}: {
  filter: KnowledgeFilter;
  name: string;
  count: number;
}) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  if (count === 0) return null;
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: wikiFilterPath(filter, undefined, undefined, { graph: true, open: true }),
  });
  const label = i18n.translate('xpack.nightshift.objectFlyout.wikiLink', {
    defaultMessage: '{count} wiki entries about {name}. Shows them in the wiki graph.',
    values: { count, name },
  });
  return (
    <EuiToolTip content={label} disableScreenReaderOutput>
      <EuiLink
        href={href}
        onClick={inAppClick(href)}
        color="text"
        aria-label={label}
        data-test-subj="nightshiftHeaderWikiLink"
      >
        <EuiIcon type="documentation" size="s" aria-hidden={true} />{' '}
        <EuiText size="xs" component="span">
          {count}
        </EuiText>
      </EuiLink>
    </EuiToolTip>
  );
};
