/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

export const RUNNING_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.runningLabel',
  { defaultMessage: 'Investigating' }
);

/** List-card status next to the age while a worker is running. */
export const IN_PROGRESS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.inProgressLabel',
  { defaultMessage: 'In progress' }
);

export const moreEntitiesLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.investigations.moreEntities', {
    defaultMessage: '+{count}',
    values: { count },
  });

/** Shown for an investigation Agent Builder has not titled yet and that has no subject to name. */
export const NEW_INVESTIGATION_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigations.newInvestigationTitle',
  { defaultMessage: 'New investigation' }
);

export const updatedAgoLabel = (age: React.ReactNode): React.ReactNode =>
  React.createElement(FormattedMessage, {
    id: 'xpack.agenticInvestigations.investigations.updatedAgo',
    defaultMessage: 'Updated {age}',
    values: { age },
  });

/** The age of an investigation the viewer has not seen since it finished: "Updated 2 minutes ago (new)". */
export const newAgeLabel = (age: React.ReactNode): React.ReactNode =>
  React.createElement(FormattedMessage, {
    id: 'xpack.agenticInvestigations.investigations.newAge',
    defaultMessage: '{age} (new)',
    values: { age },
  });
