/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { primitives } from '../../primitives';
import { openInvestigationLabel } from '../labels';

const { Actions } = primitives;

export const renderOpenAction = (url: string): ReactElement => (
  <Actions>
    <Actions.Button url={url} primary>
      {openInvestigationLabel()}
    </Actions.Button>
  </Actions>
);
