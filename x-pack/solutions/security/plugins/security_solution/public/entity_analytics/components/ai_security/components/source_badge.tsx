/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiIcon, EuiToolTip } from '@elastic/eui';
import { CardIcon } from '@kbn/fleet-plugin/public';
import { useSourcePackages } from '../hooks/use_source_packages';
import type { SourceKey } from './source_badge_config';
import { SOURCE_CONFIG } from './source_badge_config';

/** The integration's own icon, from its Fleet package, or the page's fallback while that loads. */
export const SourceIcon = ({
  source,
  size = 's',
}: {
  source: SourceKey;
  size?: 's' | 'm' | 'l';
}) => {
  const integration = useSourcePackages().get(source);
  return integration ? (
    <CardIcon
      icons={integration.icons}
      integrationName={integration.title}
      packageName={integration.name}
      version={integration.version}
      size={size}
    />
  ) : (
    <EuiIcon type={SOURCE_CONFIG[source].fallbackIcon} size={size} aria-hidden={true} />
  );
};

/**
 * One source as a badge: the integration's icon, and its name in the badge or, with `showName` off,
 * in a tooltip so several fit on a line.
 */
export const SourceBadge = ({
  source,
  showName = true,
}: {
  source: SourceKey;
  showName?: boolean;
}) => {
  const { name } = SOURCE_CONFIG[source];
  const badge = (
    <EuiBadge
      color="hollow"
      aria-label={showName ? undefined : name}
      data-test-subj={`aiSecuritySourceBadge-${source}`}
    >
      <span css={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <SourceIcon source={source} />
        {showName ? name : null}
      </span>
    </EuiBadge>
  );
  return showName ? badge : <EuiToolTip content={name}>{badge}</EuiToolTip>;
};
