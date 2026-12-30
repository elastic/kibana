/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { css } from '@emotion/react';
import { truncate } from 'lodash';
import { i18n } from '@kbn/i18n';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import type { IconType } from '@elastic/eui';
import {
  GroupedAttachmentList,
  GroupedAttachmentRow,
  ShowMoreFooter,
  type GroupedAttachmentRowAction,
  TimeAwareMarkdown,
} from '@kbn/agentic-investigations-common';
import {
  impactEntityFlyoutType,
  type ImpactEntityTarget,
} from '@kbn/agentic-investigations-impact';
import type { InvestigationEvidence } from '@kbn/agentic-investigations-impact';
import type { Impact } from '../../../common/impact/impact';
import { unionEntities } from '../../../common/impact/union_entities';
import { EvidenceView } from '../../evidence/evidence_view';
import type { InvestigationAttachmentContentProps } from '../../investigation_attachments';

/** The impact fields this view reads, shared by the stored document and the query API. */
export interface ImpactContentEntity {
  id: string;
  name?: string;
  type?: string;
  evidence?: InvestigationEvidence;
}

export interface ImpactContentProps {
  summary?: string;
  evidence?: InvestigationEvidence;
  entities?: ImpactContentEntity[];
  /** `details` also renders per-entity evidence. */
  variant: 'inline' | 'details';
  /** Present when a solution registered an entity flyout. Hosts, users, and services open it. */
  onOpenEntity?: (entity: ImpactEntityTarget) => void;
}

/** Impact summaries longer than this are cut short behind "Show more". */
const IMPACT_SUMMARY_MAX_LENGTH = 500;

const entityLabel = (entity: ImpactContentEntity): string => entity.name ?? entity.id;

/** Cuts `text` to at most `maxLength` characters at a word boundary and marks the cut. */
const truncateAtWord = (text: string, maxLength: number): string =>
  truncate(text, { length: maxLength, separator: ' ', omission: '…' });

/** Same icons the Security entity store uses, so an impacted host reads as a host everywhere. */
const ENTITY_ICON_BY_TYPE: Record<string, IconType> = {
  user: 'user',
  host: 'storage',
  service: 'vectorTriangle',
};

const entityIconType = (entity: ImpactContentEntity): IconType =>
  ENTITY_ICON_BY_TYPE[impactEntityFlyoutType(entity) ?? ''] ?? 'globe';

/**
 * One impacted entity, styled like a "What's happened" row. A host, user, or service opens the
 * entity flyout, whether recorded by Entity Store id or by name; anything else is a label.
 * Evidence stays collapsed behind the row, matching the Nightshift impact section; when an entity
 * has both, the row expands and the flyout opens from the body.
 */
const ImpactEntityRow = ({
  entity,
  onOpenEntity,
}: {
  entity: ImpactContentEntity;
  onOpenEntity?: (entity: ImpactEntityTarget) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [isExpanded, setExpanded] = useState(false);
  const opensFlyout = onOpenEntity !== undefined && impactEntityFlyoutType(entity) !== undefined;
  const openEntity = () => onOpenEntity?.({ id: entity.id, name: entity.name, type: entity.type });

  let action: GroupedAttachmentRowAction | undefined;
  if (entity.evidence) {
    action = { kind: 'expand', isExpanded, onToggle: () => setExpanded((prev) => !prev) };
  } else if (opensFlyout) {
    action = { kind: 'flyout', onClick: openEntity };
  }

  return (
    <GroupedAttachmentRow
      iconType={entityIconType(entity)}
      iconColor="subdued"
      title={entityLabel(entity)}
      subtitle={entity.type ?? impactEntityFlyoutType(entity)}
      action={action}
      data-test-subj="investigationImpactEntityRow"
    >
      {entity.evidence && isExpanded && (
        <div
          css={css`
            padding: ${euiTheme.size.m} ${euiTheme.size.xl};
          `}
          data-test-subj="investigationImpactEntityEvidence"
        >
          <EvidenceView evidence={entity.evidence} outlineChart={false} />
          {opensFlyout && (
            <EuiButtonEmpty
              size="xs"
              flush="left"
              iconType="maximize"
              onClick={openEntity}
              data-test-subj="investigationImpactEntityFlyout"
            >
              {i18n.translate('xpack.agenticInvestigations.impact.attachments.openEntity', {
                defaultMessage: 'Open {name}',
                values: { name: entityLabel(entity) },
              })}
            </EuiButtonEmpty>
          )}
        </div>
      )}
    </GroupedAttachmentRow>
  );
};

/** The flyout lists this many entities up front; "Show more" reveals the next batch. */
const INITIAL_VISIBLE_ENTITIES = 5;
const ENTITIES_PER_SHOW_MORE = 10;

const EntityList = ({
  entities,
  onOpenEntity,
}: {
  entities: ImpactContentEntity[];
  onOpenEntity?: (entity: ImpactEntityTarget) => void;
}) => {
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_ENTITIES);
  const hiddenCount = Math.max(0, entities.length - visibleCount);

  return (
    <GroupedAttachmentList data-test-subj="investigationImpactEntities">
      {entities.slice(0, visibleCount).map((entity) => (
        <ImpactEntityRow key={entity.id} entity={entity} onOpenEntity={onOpenEntity} />
      ))}
      {/* A row of the same list, like the queue's footer, so it sits inside the box under a rule. */}
      {hiddenCount > 0 && (
        <li>
          <ShowMoreFooter
            label={i18n.translate(
              'xpack.agenticInvestigations.impact.attachments.showMoreEntities',
              {
                defaultMessage: 'Show more ({count})',
                values: { count: hiddenCount },
              }
            )}
            onClick={() => setVisibleCount((count) => count + ENTITIES_PER_SHOW_MORE)}
            data-test-subj="investigationImpactEntitiesShowMore"
          />
        </li>
      )}
    </GroupedAttachmentList>
  );
};

const EntityBadges = ({ entities }: { entities: ImpactContentEntity[] }) => (
  <EuiFlexGroup gutterSize="s" wrap responsive={false} data-test-subj="investigationImpactEntities">
    {entities.map((entity) => (
      <EuiFlexItem key={entity.id} grow={false}>
        <EuiBadge color="hollow">{entityLabel(entity)}</EuiBadge>
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

const ImpactSummary = ({ summary }: { summary: string }) => {
  const [expanded, setExpanded] = useState(false);
  const trimmed = summary.trim();
  const isLong = trimmed.length > IMPACT_SUMMARY_MAX_LENGTH;
  const shown = isLong && !expanded ? truncateAtWord(trimmed, IMPACT_SUMMARY_MAX_LENGTH) : trimmed;

  return (
    <div data-test-subj="investigationImpactSummary">
      <TimeAwareMarkdown textSize="s">{shown}</TimeAwareMarkdown>
      {isLong && (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          data-test-subj="investigationImpactShowMore"
        >
          {expanded
            ? i18n.translate('xpack.agenticInvestigations.impact.attachments.showLess', {
                defaultMessage: 'Show less',
              })
            : i18n.translate('xpack.agenticInvestigations.impact.attachments.showMore', {
                defaultMessage: 'Show more',
              })}
        </EuiButtonEmpty>
      )}
    </div>
  );
};

/** Evidence chart and summary of one impact document, as flex items for a column group. */
const ImpactNarrative = ({
  summary,
  evidence,
}: {
  summary?: string;
  evidence?: InvestigationEvidence;
}) => (
  <>
    {evidence && (
      <EuiFlexItem grow={false} data-test-subj="investigationImpactEvidence">
        <EvidenceView evidence={evidence} />
      </EuiFlexItem>
    )}
    {summary?.trim() && (
      <EuiFlexItem grow={false}>
        <ImpactSummary summary={summary} />
      </EuiFlexItem>
    )}
  </>
);

/**
 * Impact of an investigation: evidence, the summary, and the affected entities. The details
 * flyout matches Nightshift's impact section. A host, user, or service opens the entity flyout;
 * the inline chat render lists entities only.
 */
export const ImpactContent: React.FC<ImpactContentProps> = ({
  summary,
  evidence,
  entities = [],
  variant,
  onOpenEntity,
}) => {
  const hasSummary = Boolean(summary?.trim());
  if (!hasSummary && !evidence && entities.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="investigationImpactEmpty">
        {i18n.translate('xpack.agenticInvestigations.impact.attachments.empty', {
          defaultMessage: 'No impact recorded yet.',
        })}
      </EuiText>
    );
  }

  if (variant !== 'details') {
    return (
      <EuiFlexGroup direction="column" gutterSize="m" data-test-subj="investigationImpact">
        {hasSummary && (
          <EuiFlexItem grow={false}>
            <ImpactSummary summary={summary ?? ''} />
          </EuiFlexItem>
        )}
        {entities.length > 0 && (
          <EuiFlexItem grow={false}>
            <EntityBadges entities={entities} />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="m" data-test-subj="investigationImpact">
      <ImpactNarrative summary={summary} evidence={evidence} />
      {entities.length > 0 && (
        <EuiFlexItem grow={false}>
          <EntityList entities={entities} onOpenEntity={onOpenEntity} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};

export const ImpactView: React.FC<
  InvestigationAttachmentContentProps<Impact> & Pick<ImpactContentProps, 'onOpenEntity'>
> = ({ document: { summary, evidence, entities }, variant, onOpenEntity }) => (
  <ImpactContent
    summary={summary}
    evidence={evidence}
    entities={entities}
    variant={variant}
    onOpenEntity={onOpenEntity}
  />
);

/**
 * Impact of every investigation linked to an escalation, as one block: each document's evidence
 * and summary in turn, then a single entity list deduped across documents.
 */
export const ImpactDetailsView: React.FC<{
  documents: Impact[];
  onOpenEntity?: ImpactContentProps['onOpenEntity'];
}> = ({ documents, onOpenEntity }) => {
  const entities = useMemo(
    () => unionEntities(documents.flatMap((document) => document.entities ?? [])),
    [documents]
  );
  const hasNarrative = documents.some(({ summary, evidence }) => summary?.trim() || evidence);

  if (!hasNarrative && entities.length === 0) {
    return <ImpactContent variant="details" />;
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="m" data-test-subj="investigationImpact">
      {documents.map(({ id, summary, evidence }) => (
        <ImpactNarrative key={id} summary={summary} evidence={evidence} />
      ))}
      {entities.length > 0 && (
        <EuiFlexItem grow={false}>
          <EntityList entities={entities} onOpenEntity={onOpenEntity} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
