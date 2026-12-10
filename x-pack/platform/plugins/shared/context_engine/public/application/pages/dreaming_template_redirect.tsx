/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Redirect, useParams } from 'react-router-dom';
import { AI_INDEX_CREATED_LOCATION_STATE } from '../ai_index_created_location_state';
import { useSetupWizardEnabled } from '../hooks/use_setup_wizard_enabled';
import { getAiIndexDetailPath, getAiIndexSettingsPath } from '../paths';

/**
 * The page that used to set up dreaming for a new AI index. Dreaming is now set up in the setup
 * wizard, which a new AI index opens on its Overview, or in Settings, where dreaming starts as not
 * set up. The old link lands on the same place the create flow does.
 */
export const DreamingTemplateRedirect = () => {
  const { id: aiIndexId } = useParams<{ id: string }>();
  const isSetupWizardEnabled = useSetupWizardEnabled();

  return isSetupWizardEnabled ? (
    <Redirect
      to={{ pathname: getAiIndexDetailPath(aiIndexId), state: AI_INDEX_CREATED_LOCATION_STATE }}
    />
  ) : (
    <Redirect to={getAiIndexSettingsPath(aiIndexId)} />
  );
};
