/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import { oneLine } from '../../lib';
import type { NotifiableInvestigation } from '../types';
import { primitives } from '../../primitives';

const { Header } = primitives;

const MAX_HEADER_LENGTH = 200;

export const renderTitle = ({ title }: NotifiableInvestigation): ReactElement => (
  <Header>{clampSlackText(oneLine(title) || 'Investigation', MAX_HEADER_LENGTH)}</Header>
);
