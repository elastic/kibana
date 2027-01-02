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
import type { IconName } from '@kbn/isomer-components';
import { oneLine } from '../../lib';
import { primitives } from '../../primitives';

const { Context } = primitives;

const MAX_CONTEXT_ITEM_LENGTH = 500;

export interface Moment {
  at: string;
  label: string;
}

export interface Fact {
  text: string;
  icon?: IconName;
}

export const startedAt = (createdAt: string | undefined): Moment | undefined =>
  createdAt
    ? {
        at: createdAt,
        label: i18n.translate('xpack.nightshiftIsomer.investigation.startedLabel', {
          defaultMessage: 'Started',
        }),
      }
    : undefined;

export interface ContextParams {
  moment?: Moment;
  facts?: Fact[];
  automationName?: string;
}

const automationLabel = (name: string): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.automationLabel', {
    defaultMessage: 'Automation: {name}',
    values: { name },
  });

/** Renders a time, then plain facts, then the automation on one line, or `null` when all are empty. */
export const renderContext = ({
  moment,
  facts = [],
  automationName,
}: ContextParams): ReactElement | null => {
  const automation = automationName ? automationLabel(oneLine(automationName)) : '';
  const present: Fact[] = [...facts, { text: automation }].filter(({ text }) => text);
  if (!moment && present.length === 0) {
    return null;
  }
  return (
    <Context>
      {moment && (
        <Context.Item key="time" time={moment.at}>
          {moment.label}
        </Context.Item>
      )}
      {present.map(({ text, icon }, index) => (
        <Context.Item key={index} icon={icon}>
          {clampSlackText(oneLine(text), MAX_CONTEXT_ITEM_LENGTH)}
        </Context.Item>
      ))}
    </Context>
  );
};
