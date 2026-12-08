/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiLink, EuiText, EuiToolTip } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { wikiFilterPath } from '../../common/ownership_urls';
import { useInAppClick } from '../../components/ui/service_link';
import { useKibana } from '../../hooks/use_kibana';

export type WikiFilter = 'with' | 'without';

export const parseWikiFilter = (value: string | null | undefined): WikiFilter | undefined =>
  value === 'with' || value === 'without' ? value : undefined;

const pluralType = (type: string) => {
  const name = type.replace(/_/g, ' ');
  const word = name.endsWith('y') ? `${name.slice(0, -1)}ies` : `${name}s`;
  return word.charAt(0).toUpperCase() + word.slice(1);
};

/** "Runbooks 3, Postmortems 2", biggest first. */
export const splitByType = (byType: Record<string, number> | undefined): string =>
  Object.entries(byType ?? {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([type, count]) => `${pluralType(type)} ${count}`)
    .join(', ');

/** How many wiki entries are linked; the number opens the wiki filtered to the team or service. */
export const WikiCountCell = ({
  count,
  byType,
  filter,
}: {
  count: number | undefined;
  byType: Record<string, number> | undefined;
  filter: { team: string } | { service: string };
}) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  if (count === undefined) {
    return <>—</>;
  }
  if (count === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="nightshiftWikiCount-zero">
        0
      </EuiText>
    );
  }
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: wikiFilterPath(filter) });
  return (
    <EuiToolTip
      content={
        splitByType(byType) ||
        i18n.translate('xpack.nightshift.wikiCount.entries', {
          defaultMessage: '{count, plural, one {# entry} other {# entries}}',
          values: { count },
        })
      }
    >
      <EuiLink href={href} onClick={inAppClick(href)} data-test-subj="nightshiftWikiCount">
        {count}
      </EuiLink>
    </EuiToolTip>
  );
};

export const WIKI_FILTER_LABEL = i18n.translate('xpack.nightshift.wikiCount.filterLabel', {
  defaultMessage: 'Wiki entries',
});

export const WIKI_FILTER_OPTIONS = [
  {
    value: 'with',
    label: i18n.translate('xpack.nightshift.wikiCount.with', { defaultMessage: 'With entries' }),
  },
  {
    value: 'without',
    label: i18n.translate('xpack.nightshift.wikiCount.without', {
      defaultMessage: 'Without entries',
    }),
  },
];
