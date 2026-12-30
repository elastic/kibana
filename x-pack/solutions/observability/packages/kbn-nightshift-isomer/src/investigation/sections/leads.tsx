/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import type { ReactElement } from 'react';
import { primitives } from '../../primitives';
import type { NotifiableInvestigation } from '../types';
import { findingBody, FINDING_LABELS, findingsOf } from './findings';
import type { FindingKind } from './findings';

const { Header, Markdown } = primitives;

/** Renders the leads of the given kinds of finding, each under its own heading. */
export const renderLeads = (
  investigation: NotifiableInvestigation,
  kinds: readonly FindingKind[]
): ReactElement[] =>
  findingsOf(investigation)
    .filter(({ kind, lead }) => lead && kinds.includes(kind))
    .map(({ kind, lead }) => (
      <Fragment key={kind}>
        <Header level={2}>{FINDING_LABELS[kind]}</Header>
        <Markdown text={kind === 'conclusion' ? findingBody(kind, lead) : lead} />
      </Fragment>
    ));
