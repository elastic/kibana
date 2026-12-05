/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentType } from 'react';
import { GUIDED_API_HOME_CARD } from './guided_api_content';
import { GuidedApiWizard } from './guided_api_wizard';
import { SAMPLE_APP_HOME_CARD } from './sample_app_content';
import { SampleAppWizard } from './sample_app_wizard';
import type { WizardHomeCard } from './types';
import { UPLOAD_FILE_HOME_CARD } from './upload_file_content';
import { UploadFileWizard } from './upload_file_wizard';

interface WizardRegistration {
  card: WizardHomeCard;
  Wizard: ComponentType;
}

/** Every onboarding wizard, in home page card order. Drives both the home cards and the routes. */
export const WIZARDS: readonly WizardRegistration[] = [
  { card: SAMPLE_APP_HOME_CARD, Wizard: SampleAppWizard },
  { card: GUIDED_API_HOME_CARD, Wizard: GuidedApiWizard },
  { card: UPLOAD_FILE_HOME_CARD, Wizard: UploadFileWizard },
];
