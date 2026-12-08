/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { useOwnershipServices } from '../../../data/ownership/use_ownership_api';
import { nameKey } from './knowledge_graph';

/**
 * Whether the service shows up in `service.name`, from the same `seen_in_data` the Services list
 * reads. Nothing is drawn while that is loading, and nothing when there is no way to read it.
 */
export const TelemetryLine = ({ service }: { service: string }) => {
  const { data, isLoading } = useOwnershipServices();
  if (isLoading || !data) {
    return null;
  }
  const record = (data.services ?? []).find(
    (candidate) => nameKey(candidate.name) === nameKey(service)
  );
  const seen = record?.seen_in_data?.last_seen;
  return (
    <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgeTelemetry">
      {seen ? (
        <>
          {i18n.translate('xpack.nightshift.knowledge.telemetry.seen', {
            defaultMessage: 'Seen in telemetry, last',
          })}{' '}
          <FormattedRelative value={seen} />
        </>
      ) : (
        i18n.translate('xpack.nightshift.knowledge.telemetry.notSeen', {
          defaultMessage: 'Not seen in telemetry',
        })
      )}
    </EuiText>
  );
};
