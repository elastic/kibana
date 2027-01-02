/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
import type { ReactElement } from 'react';
import { i18n } from '@kbn/i18n';
import { truncateAtSentence } from '../../../lib';
import { primitives } from '../../../primitives';
import { affectedLabel } from '../../labels';
import type { NotifiableInvestigation } from '../../types';
import { renderAffected } from '../affected';
import { findingBody, FINDING_LABELS, findingsOf } from '../findings';

const { Disclosure, Header, Markdown } = primitives;

const MAX_DETAIL_LENGTH = 800;

const detailsTitle = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.detailsTitle', {
    defaultMessage: 'Investigation details',
  });

const detailsSubtitle = (): string =>
  i18n.translate('xpack.nightshiftIsomer.investigation.detailsSubtitle', {
    defaultMessage: 'The rest of the findings, with their evidence',
  });

/** Whether the impact is only entity names, which its lead already lists. */
const isImpactOnlyNames = ({ impact }: NotifiableInvestigation): boolean =>
  ![impact, ...(impact?.entities ?? [])].some((each) => each?.description?.trim()) &&
  !impact?.summary?.trim();

const findingGroups = (investigation: NotifiableInvestigation): ReactElement[] => {
  const affected = isImpactOnlyNames(investigation) ? null : renderAffected(investigation);
  return findingsOf(investigation)
    .filter(({ kind, detail, evidence }) => detail || evidence || (kind === 'impact' && affected))
    .map(({ kind, detail, evidence }) => {
      const text = [detail, evidence]
        .filter(Boolean)
        .map((part) => truncateAtSentence(part ?? '', MAX_DETAIL_LENGTH))
        .join('\n\n');
      return (
        <Fragment key={kind}>
          <Header level={4}>{FINDING_LABELS[kind]}</Header>
          {text && <Markdown text={findingBody(kind, text)} />}
          {kind === 'impact' && affected && (
            <>
              <Markdown text={affectedLabel()} />
              {affected}
            </>
          )}
        </Fragment>
      );
    });
};

/** Renders everything beyond the leads in one disclosure, or `null` when there is nothing more. */
export const renderDetails = (investigation: NotifiableInvestigation): ReactElement | null => {
  const groups = findingGroups(investigation);
  if (groups.length === 0) {
    return null;
  }
  return (
    <Disclosure title={detailsTitle()} subtitle={detailsSubtitle()}>
      {groups}
    </Disclosure>
  );
};
