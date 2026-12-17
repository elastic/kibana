/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import type { ReactElement } from 'react';
import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { LIST_ITEM, truncateAtSentence } from '../../../lib';
import { primitives } from '../../../primitives';
import type { NotifiableInvestigation } from '../../types';
import { FINDING_LABELS, findingsOf } from '../findings';
import type { Finding } from '../findings';
import { hypothesesText } from './hypotheses';
import { proposalsText } from './proposals';

const { Disclosure, Divider, Markdown } = primitives;

const MAX_DETAIL_LENGTH = 800;

const conclusionBody = (text: string) =>
  LIST_ITEM.test(text) ? md.authored(text) : md.blockquote(md.authored(text));

const findingDetails = (findings: Finding[]): string[] =>
  findings
    .filter(({ detail, tail }) => detail || tail)
    .map(({ kind, detail, tail }) => {
      const text = [truncateAtSentence(detail, MAX_DETAIL_LENGTH), tail]
        .filter(Boolean)
        .join('\n\n');
      return serializeMarkdown([
        md.paragraph(md.strong(FINDING_LABELS[kind])),
        kind === 'conclusion' ? conclusionBody(text) : md.authored(text),
      ]);
    });

/** Renders everything beyond the leads in one disclosure, or `null` when there is nothing more. */
export const renderDetails = (investigation: NotifiableInvestigation): ReactElement | null => {
  const { hypotheses, recommendations } = investigation;
  const groups = [
    ...findingDetails(findingsOf(investigation)),
    hypothesesText(hypotheses ?? []),
    proposalsText(recommendations ?? []),
  ].filter(Boolean);
  if (groups.length === 0) {
    return null;
  }
  return (
    <Disclosure title="Investigation details">
      {groups.map((text, index) => (
        <Fragment key={index}>
          {index > 0 && <Divider />}
          <Markdown text={text} />
        </Fragment>
      ))}
    </Disclosure>
  );
};
