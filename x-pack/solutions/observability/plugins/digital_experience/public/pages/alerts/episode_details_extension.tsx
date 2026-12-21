/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, lazy } from 'react';
import type { HttpSetup } from '@kbn/core/public';
import type { EpisodeDetailsExtension } from '@kbn/alerting-v2-plugin/public';
import { isDigitalExperienceRule } from '../../../common/alert_templates';

const DigitalExperienceEpisodeDetails = lazy(() =>
  import('./episode_details').then(({ DigitalExperienceEpisodeDetails: component }) => ({
    default: component,
  }))
);

export const DIGITAL_EXPERIENCE_EPISODE_DETAILS_EXTENSION_ID = 'digitalExperience';

/** Adds the Digital Experience link-back and sample sessions to the details of its rules' alerts. */
export const createEpisodeDetailsExtension = (http: HttpSetup): EpisodeDetailsExtension => ({
  id: DIGITAL_EXPERIENCE_EPISODE_DETAILS_EXTENSION_ID,
  isApplicable: ({ rule }) => isDigitalExperienceRule(rule),
  render: (props) => (
    <Suspense fallback={null}>
      <DigitalExperienceEpisodeDetails {...props} http={http} />
    </Suspense>
  ),
});
