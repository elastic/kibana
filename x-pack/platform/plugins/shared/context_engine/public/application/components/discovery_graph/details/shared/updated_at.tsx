/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { KiFormattedDate } from '../../../ki/shared/ki_formatted_date';

export const DetailsUpdatedAt = ({ value }: { value: string }): React.ReactElement => (
  <FormattedMessage
    id="xpack.contextEngine.discoveryGraph.details.updatedAt"
    defaultMessage="Updated {relativeTime}"
    values={{ relativeTime: <KiFormattedDate value={value} /> }}
  />
);
