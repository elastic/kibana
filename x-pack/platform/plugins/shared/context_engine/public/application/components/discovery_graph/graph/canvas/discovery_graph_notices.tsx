/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup } from '@elastic/eui';
import { KbnDangerCallout, KbnWarningCallout } from '@kbn/ui-callout';
import React from 'react';

export interface DiscoveryGraphNotice {
  id: string;
  severity: 'danger' | 'warning';
  title: React.ReactNode;
  body?: React.ReactNode;
  'data-test-subj': string;
}

const DiscoveryGraphNoticeCallout = ({
  notice,
}: {
  notice: DiscoveryGraphNotice;
}): React.ReactElement => {
  if (notice.severity === 'danger') {
    return (
      <KbnDangerCallout
        size="s"
        announceOnMount
        title={notice.title}
        data-test-subj={notice['data-test-subj']}
      >
        {notice.body}
      </KbnDangerCallout>
    );
  }

  return (
    <KbnWarningCallout size="s" title={notice.title} data-test-subj={notice['data-test-subj']}>
      {notice.body}
    </KbnWarningCallout>
  );
};

export const DiscoveryGraphNotices = ({
  notices,
}: {
  notices: readonly DiscoveryGraphNotice[];
}): React.ReactElement | null => {
  if (notices.length === 0) {
    return null;
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
      {notices.map((notice) => (
        <DiscoveryGraphNoticeCallout key={notice.id} notice={notice} />
      ))}
    </EuiFlexGroup>
  );
};
