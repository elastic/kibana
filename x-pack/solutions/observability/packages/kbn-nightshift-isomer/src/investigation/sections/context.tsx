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
import { primitives } from '../../primitives';

const { Context } = primitives;

const MAX_CONTEXT_ITEM_LENGTH = 500;

/** Renders the status and automation name on one line, or `null` when both are empty. */
export const renderContext = (status: string, automationName?: string): ReactElement | null => {
  const automation = automationName ? `Automation: ${oneLine(automationName)}` : '';
  const present = [status, automation].filter(Boolean);
  if (present.length === 0) {
    return null;
  }
  return (
    <Context>
      {present.map((text, index) => (
        <Context.Item key={index}>
          {clampSlackText(oneLine(text), MAX_CONTEXT_ITEM_LENGTH)}
        </Context.Item>
      ))}
    </Context>
  );
};
