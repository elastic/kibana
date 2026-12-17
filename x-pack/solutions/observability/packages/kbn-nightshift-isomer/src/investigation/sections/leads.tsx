/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactElement } from 'react';
import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { primitives } from '../../primitives';
import type { NotifiableInvestigation } from '../types';
import { FINDING_LABELS, findingsOf } from './findings';
import type { Finding } from './findings';

const { Markdown } = primitives;

const leadText = ({ kind, lead }: Finding): string => {
  const label = FINDING_LABELS[kind];
  return kind === 'conclusion'
    ? serializeMarkdown([md.paragraph(md.strong(label)), md.blockquote(md.authored(lead))])
    : `**${label}**\n${lead}`;
};

/** Renders one node per finding, so each lead is its own Slack block. */
export const renderLeads = (investigation: NotifiableInvestigation): ReactElement[] =>
  findingsOf(investigation)
    .filter(({ lead }) => lead)
    .map((finding) => <Markdown key={finding.kind} text={leadText(finding)} />);
