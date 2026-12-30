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
import { primitives } from '../../primitives';

const { Markdown, Section } = primitives;

const MAX_FAILURE_REASON_LENGTH = 1500;

const failureTitle = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.failureTitle', {
    defaultMessage: 'What went wrong',
  });

export const renderFailure = (reason: string): ReactElement => (
  <Section title={failureTitle()}>
    <Markdown text={clampSlackText(reason, MAX_FAILURE_REASON_LENGTH)} />
  </Section>
);
