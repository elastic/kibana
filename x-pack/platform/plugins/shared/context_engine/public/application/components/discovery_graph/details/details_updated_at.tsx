/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FormattedMessage, FormattedRelative } from '@kbn/i18n-react';
import React from 'react';

interface DetailsUpdatedAtProps {
  /** ISO timestamp. Renders nothing when it is missing or not a date. */
  value: string | undefined;
}

export const DetailsUpdatedAt = ({ value }: DetailsUpdatedAtProps): React.ReactElement | null => {
  if (value === undefined) {
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return (
    <FormattedMessage
      id="xpack.contextEngine.discoveryGraph.details.updatedAt"
      defaultMessage="Updated {relativeTime}"
      values={{ relativeTime: <FormattedRelative value={date} /> }}
    />
  );
};
