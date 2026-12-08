/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { useInAppClick } from '../../components/ui/service_link';
import { useKibana } from '../../hooks/use_kibana';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useConnectedSources } from './connected_sources';
import type { EvidenceLink, EvidenceRow } from './evidence_rows';
import { relativeTime } from './seen_in_data';

const Link = ({ link }: { link: EvidenceLink }) => {
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  if (link.url) {
    return (
      <EuiLink href={link.url} target="_blank" external data-test-subj="nightshiftEvidenceLink">
        {link.label}
      </EuiLink>
    );
  }
  const href = application.getUrlForApp(
    link.app === 'nightshift' ? NIGHTSHIFT_APP_ID : (link.app ?? NIGHTSHIFT_APP_ID),
    { path: link.path ?? '' }
  );
  return (
    <EuiLink href={href} onClick={inAppClick(href)} data-test-subj="nightshiftEvidenceLink">
      {link.label}
    </EuiLink>
  );
};

/**
 * "Evidence (N)", closed until opened: each thing that backs the record, with the source's logo,
 * what was seen, when, and a link where there is one. Hidden when there is nothing.
 */
export const EvidenceSection = ({
  rows,
  isOpen,
  onToggle,
  headingRef,
}: {
  rows: EvidenceRow[];
  /** Controlled by the flyout, so its "Evidence · N" link can open it; uncontrolled otherwise. */
  isOpen?: boolean;
  onToggle?: (isOpen: boolean) => void;
  /** The heading, so the flyout's link can move focus to it. */
  headingRef?: React.Ref<HTMLHeadingElement>;
}) => {
  const id = useGeneratedHtmlId({ prefix: 'nightshiftEvidence' });
  const { toConnector, resolve } = useConnectedSources();
  if (rows.length === 0) {
    return null;
  }
  const iconOf = (source: string | undefined) => {
    if (!source) {
      return 'document';
    }
    if (source.startsWith('Data')) {
      return 'inspect';
    }
    if (source === 'investigation') {
      return 'search';
    }
    return resolve(toConnector(source) ?? source).icon;
  };
  return (
    <EuiAccordion
      id={id}
      initialIsOpen={false}
      {...(isOpen !== undefined
        ? { forceState: isOpen ? ('open' as const) : ('closed' as const), onToggle }
        : {})}
      buttonContent={
        <EuiTitle size="xxs">
          <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {i18n.translate('xpack.nightshift.evidence.title', {
              defaultMessage: 'Evidence ({count})',
              values: { count: rows.length },
            })}
          </h3>
        </EuiTitle>
      }
      paddingSize="s"
      data-test-subj="nightshiftEvidence"
    >
      {rows.map((row) => (
        <EuiFlexGroup
          key={row.key}
          gutterSize="s"
          alignItems="center"
          responsive={false}
          wrap
          data-test-subj={`nightshiftEvidenceRow-${row.key}`}
        >
          <EuiFlexItem grow={false}>
            <EuiIcon type={iconOf(row.source)} size="s" aria-hidden />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="s">{row.text}</EuiText>
            {row.at ? (
              <EuiText size="xs" color="subdued">
                {relativeTime(row.at)}
              </EuiText>
            ) : null}
          </EuiFlexItem>
          {row.links.map((link) => (
            <EuiFlexItem grow={false} key={link.label}>
              <Link link={link} />
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      ))}
    </EuiAccordion>
  );
};
