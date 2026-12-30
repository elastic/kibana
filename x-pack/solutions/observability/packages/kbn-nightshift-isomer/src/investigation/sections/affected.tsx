/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import { oneLine, plainMarkdown, truncateAtSentence } from '../../lib';
import { primitives } from '../../primitives';
import { moreLabel } from '../labels';
import type { NotifiableInvestigation } from '../types';

const { Tags } = primitives;

export const MAX_AFFECTED = 5;
const MAX_ENTITY_DESCRIPTION_LENGTH = 300;
const MAX_TAG_LENGTH = 50;

/** The prose before a description's first Markdown table, whose rows a one-line tag cannot show. */
const beforeTable = (value: string): string => {
  const [prose, ...table] = value.split(/^\s*\|/m);
  return table.length > 0 ? prose.trim().replace(/:$/, '.') : value;
};

/** Renders each affected entity as a tag followed by what happened to it, or `null` when there are none. */
export const renderAffected = ({ impact }: NotifiableInvestigation): ReactElement | null => {
  const entities = (impact?.entities ?? [])
    .map(({ name, description }) => ({ name: oneLine(name), description: description?.trim() }))
    .filter(({ name }) => name);
  if (entities.length === 0) {
    return null;
  }
  const hidden = entities.length - MAX_AFFECTED;
  return (
    <Tags list>
      {entities.slice(0, MAX_AFFECTED).map(({ name, description }, index) => (
        <Tags.Item key={index} tags={[{ text: clampSlackText(name, MAX_TAG_LENGTH) }]}>
          {truncateAtSentence(
            oneLine(plainMarkdown(beforeTable(description ?? ''))),
            MAX_ENTITY_DESCRIPTION_LENGTH
          ) || undefined}
        </Tags.Item>
      ))}
      {hidden > 0 && <Tags.Item key="more">{moreLabel(hidden)}</Tags.Item>}
    </Tags>
  );
};
