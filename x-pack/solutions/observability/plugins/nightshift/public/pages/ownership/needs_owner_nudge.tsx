/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ServiceRow } from './ownership_model';

/** Services a GitHub scan found that nobody owns yet (still only suggestions). */
export const countGithubServicesNeedingOwner = (
  rows: ReadonlyArray<Pick<ServiceRow, 'owner' | 'state' | 'sources'>>
): number =>
  rows.filter(
    (row) => !row.owner && row.state === 'suggested' && row.sources.some((s) => /^github$/i.test(s))
  ).length;

/** One compact line: how many services found in GitHub need an owner, and a way to ask for help. */
export function NeedsOwnerNudge({
  count,
  onAsk,
}: {
  count: number;
  onAsk: () => void;
}): React.ReactElement | null {
  if (count <= 0) return null;
  return (
    <>
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        wrap
        responsive={false}
        data-test-subj="nightshiftNeedsOwnerNudge"
      >
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            {i18n.translate('xpack.nightshift.servicesList.needsOwnerNudge', {
              defaultMessage:
                '{count, plural, one {# service} other {# services}} found from GitHub {count, plural, one {needs} other {need}} an owner.',
              values: { count },
            })}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType="sparkles"
            onClick={onAsk}
            data-test-subj="nightshiftNeedsOwnerAsk"
          >
            {i18n.translate('xpack.nightshift.servicesList.needsOwnerAsk', {
              defaultMessage: 'Help me find owners',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
    </>
  );
}
