/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import { i18n } from '@kbn/i18n';
import { oneLine } from '../../lib';
import { primitives } from '../../primitives';
import type { NotifiableInvestigation } from '../types';

const { Header } = primitives;

const MAX_HEADER_LENGTH = 200;

const untitledLabel = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.untitledLabel', {
    defaultMessage: 'Investigation',
  });

export const renderTitle = ({ title }: NotifiableInvestigation, url: string): ReactElement => (
  <Header level={1} {...{ url }}>
    {clampSlackText(oneLine(title) || untitledLabel(), MAX_HEADER_LENGTH)}
  </Header>
);
