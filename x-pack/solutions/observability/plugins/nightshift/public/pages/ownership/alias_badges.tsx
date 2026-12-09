/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';

export interface AliasView {
  name: string;
  /** The system an importer got it from ("Rootly: Capacity SRE" came from Rootly). */
  source?: string;
}

const PREFIXED = /^([^:]{1,40}):\s+(.+)$/;

/**
 * Aliases for display: an importer's "Source: Name" shows as just the name, with the source kept
 * for the hover; identical names are listed once. The stored values are not changed.
 */
export const aliasViews = (aliases: readonly string[]): AliasView[] => {
  const seen = new Map<string, AliasView>();
  for (const alias of aliases) {
    const match = PREFIXED.exec(alias.trim());
    const view: AliasView = match
      ? { name: match[2].trim(), source: match[1].trim() }
      : { name: alias.trim() };
    const key = view.name.toLowerCase();
    if (view.name && !seen.has(key)) {
      seen.set(key, view);
    }
  }
  return [...seen.values()];
};

/** Aliases as a row of small hollow tags; the source of an imported one is in its tooltip. */
export const AliasBadges = ({ aliases }: { aliases: readonly string[] }) => (
  <EuiFlexGroup
    gutterSize="xs"
    wrap
    responsive={false}
    alignItems="center"
    data-test-subj="nightshiftAliasBadges"
  >
    {aliasViews(aliases).map((alias) => (
      <EuiFlexItem grow={false} key={alias.name.toLowerCase()}>
        {alias.source ? (
          <EuiToolTip
            content={i18n.translate('xpack.nightshift.aliasBadges.from', {
              defaultMessage: 'Known as {name} in {source}',
              values: { name: alias.name, source: alias.source },
            })}
          >
            <EuiBadge color="hollow" tabIndex={0} data-test-subj="nightshiftAliasBadge">
              {alias.name}
            </EuiBadge>
          </EuiToolTip>
        ) : (
          <EuiBadge color="hollow" data-test-subj="nightshiftAliasBadge">
            {alias.name}
          </EuiBadge>
        )}
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);
