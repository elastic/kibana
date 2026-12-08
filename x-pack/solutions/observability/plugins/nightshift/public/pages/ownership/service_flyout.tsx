/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiForm,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
} from '@elastic/eui';
import {
  SERVICE_KINDS,
  type ServiceKind,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipServices,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { FreshnessDot, LastSetLine } from './freshness';
import { askMissingForService, missingForService } from './ask_missing';
import { InvestigationsSection } from './investigations_section';
import { KnowledgeSection } from './knowledge_card';
import {
  DetailsSection,
  ObjectFlyout,
  RelatedLink,
  useObjectTabs,
  type FlyoutLevel,
  type KeyFact,
} from './object_flyout';
import {
  latestLastSet,
  serviceReviewItems,
  serviceSources,
  serviceState,
  type KnownState,
} from './ownership_model';
import { seenInDataLine } from './seen_in_data';
import { TeamComboBox } from './team_combo_box';
import { buildEvidenceRows } from './evidence_rows';
import { stateTooltip } from './record_line';
import { OwnershipStateBadge, StateMark, stateMarkLabel } from './state_badge';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';
import { useObjectEvidence } from './use_object_evidence';

/** Accepting a service whose only pending owner is one team names that team. */
const decisionOf = (service: ServiceRecord) => ({
  id: service.name,
  team: service.owner?.status === 'suggested' ? service.owner.team : undefined,
});

/**
 * A suggested or seen-only service has one decision, Confirm in the header, so its own "new
 * service" item is left out of To confirm unless several teams are suggested (then it stays).
 */
const reviewItemsBesidesConfirm = (service: ServiceRecord) => {
  const items = serviceReviewItems(service);
  const own = items.filter(({ kind }) => kind === 'suggested_service' || kind === 'new_service');
  return serviceState(service) !== 'confirmed' && own.length <= 1
    ? items.filter((item) => !own.includes(item))
    : items;
};

/** The owner, kind and telemetry names, as one edit; each write is accepted and records who. */
const KIND_LABELS: Record<ServiceKind, string> = {
  service: i18n.translate('xpack.nightshift.serviceFlyout.kind.service', {
    defaultMessage: 'Service',
  }),
  job: i18n.translate('xpack.nightshift.serviceFlyout.kind.job', { defaultMessage: 'Job' }),
  database: i18n.translate('xpack.nightshift.serviceFlyout.kind.database', {
    defaultMessage: 'Database',
  }),
  queue: i18n.translate('xpack.nightshift.serviceFlyout.kind.queue', { defaultMessage: 'Queue' }),
  other: i18n.translate('xpack.nightshift.serviceFlyout.kind.other', {
    defaultMessage: 'Other (for example an external dependency)',
  }),
};

/** The owner, kind and telemetry names, as one edit; each write is accepted and records who. */
const ServiceEdit = ({ service, onDone }: { service: ServiceRecord; onDone: () => void }) => {
  const { data } = useOwnershipTeams();
  const { data: list } = useOwnershipServices();
  const { patchService } = useOwnershipApiActions();
  const [team, setTeam] = useState(service.owner?.team);
  const [kind, setKind] = useState<ServiceKind | undefined>(service.kind);
  const [names, setNames] = useState<string[]>(service.telemetry_names ?? []);
  const known = [
    ...new Set((list?.services ?? []).flatMap((entry) => entry.telemetry_names ?? [])),
  ].sort();
  return (
    <EuiForm component="div" data-test-subj="nightshiftServiceEdit">
      <EuiFormRow
        label={FIELD_LABELS.owner}
        helpText={i18n.translate('xpack.nightshift.serviceFlyout.ownerHelp', {
          defaultMessage: 'Type to find a team. Confirmed teams come first.',
        })}
        fullWidth
      >
        <>
          <LastSetLine lastSet={service.meta?.owner?.last_set} />
          <TeamComboBox
            teams={data?.teams ?? []}
            value={team}
            onChange={setTeam}
            placeholder={FIELD_LABELS.owner}
            ariaLabel={FIELD_LABELS.owner}
            testSubject="nightshiftServiceEditOwner"
          />
        </>
      </EuiFormRow>
      <EuiFormRow label={FIELD_LABELS.kind} fullWidth>
        <>
          <LastSetLine lastSet={service.meta?.kind?.last_set} />
          <EuiSuperSelect<ServiceKind>
            fullWidth
            compressed
            valueOfSelected={kind}
            options={SERVICE_KINDS.map((value) => ({
              value,
              inputDisplay: KIND_LABELS[value],
              'data-test-subj': `nightshiftServiceEditKind-${value}`,
            }))}
            onChange={setKind}
            placeholder={FIELD_LABELS.kind}
            data-test-subj="nightshiftServiceEditKind"
          />
        </>
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('xpack.nightshift.serviceFlyout.telemetryNames', {
          defaultMessage: 'Telemetry names',
        })}
        helpText={i18n.translate('xpack.nightshift.serviceFlyout.telemetryHelp', {
          defaultMessage: 'The service.name values it has in your data. Type one and press Enter.',
        })}
        fullWidth
      >
        <>
          <LastSetLine lastSet={service.meta?.telemetry_names?.last_set} />
          <EuiComboBox
            fullWidth
            compressed
            delimiter=","
            options={known.map((label) => ({ label }))}
            selectedOptions={names.map((label) => ({ label }))}
            onChange={(picked) => setNames(picked.map(({ label }) => label))}
            onCreateOption={(value) => {
              const label = value.trim();
              if (label && !names.includes(label)) {
                setNames([...names, label]);
              }
            }}
            aria-label={i18n.translate('xpack.nightshift.serviceFlyout.telemetryNames', {
              defaultMessage: 'Telemetry names',
            })}
            data-test-subj="nightshiftServiceEditTelemetry"
          />
        </>
      </EuiFormRow>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            fill
            isLoading={patchService.isLoading}
            data-test-subj="nightshiftServiceEditSave"
            onClick={async () => {
              try {
                await patchService.mutateAsync({
                  id: service.name,
                  body: {
                    ...(team && team !== service.owner?.team ? { team } : {}),
                    ...(kind && kind !== service.kind ? { kind } : {}),
                    ...(names.join(',') !== (service.telemetry_names ?? []).join(',')
                      ? { telemetry_names: names }
                      : {}),
                  },
                });
                onDone();
              } catch {
                // The write's toast says what failed; the form stays open.
              }
            }}
          >
            {i18n.translate('xpack.nightshift.serviceFlyout.save', { defaultMessage: 'Save' })}
          </EuiButton>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" onClick={onDone}>
            {i18n.translate('xpack.nightshift.serviceFlyout.cancel', { defaultMessage: 'Cancel' })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiForm>
  );
};

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFlyout.type', {
  defaultMessage: 'Service',
});

/**
 * A service, in the one object layout: Details (owner with its state, seen in data, kind), then
 * investigations, knowledge and evidence. The owner is the team, so there is no separate Team row.
 */
export const ServiceFlyout = ({
  id,
  level = 'main',
  onClose,
  onOpenAsMain,
}: {
  id: string;
  level?: FlyoutLevel;
  onClose: () => void;
  onOpenAsMain?: () => void;
}) => {
  const { application } = useKibana().services;
  const { canManage } = getNightshiftCapabilities(application.capabilities.nightshift);
  const { data: fetched, isLoading, isError } = useOwnershipService(id);
  // What the data shows comes with the list, not with the record.
  const { data: list } = useOwnershipServices();
  const listed = list?.services.find(({ name }) => name === id);
  const seen = listed?.seen_in_data;
  const service = fetched ? { ...fetched, seen_in_data: fetched.seen_in_data ?? seen } : undefined;
  const { services: investigationCounts } = useFetchInvestigationServices();
  const { acceptService, dismissService } = useOwnershipApiActions();
  const [isEditing, setIsEditing] = useState(false);
  const tabs = useObjectTabs(level);

  const investigations = investigationCounts.find(
    (entry) => entry.service.trim().toLowerCase() === id.trim().toLowerCase()
  )?.count;
  const state = service ? (serviceState(service) as KnownState) : undefined;
  const sources = service ? serviceSources(service) : [];
  const evidence = service
    ? buildEvidenceRows({
        record: service,
        meta: service.meta,
        suggestions: service.suggestions,
        seen: service.seen_in_data,
        service: service.name,
        investigations,
        // From the service's own route: the list leaves wiki links out, to stay fast.
        wiki: fetched?.wiki_evidence,
        sources,
      })
    : [];

  const keyFacts: KeyFact[] = service
    ? [
        {
          key: 'owner',
          label: FIELD_LABELS.owner,
          value: (
            <div data-test-subj="nightshiftServiceOwner">
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                <EuiFlexItem grow={false} css={{ minInlineSize: 0, maxInlineSize: '100%' }}>
                  {service.owner ? (
                    <RelatedLink to={{ kind: 'team', id: service.owner.team }} truncate>
                      {service.owner.name}
                    </RelatedLink>
                  ) : (
                    <EuiText size="s" color="subdued">
                      {i18n.translate('xpack.nightshift.serviceFlyout.noOwner', {
                        defaultMessage: 'No owner',
                      })}
                    </EuiText>
                  )}
                </EuiFlexItem>
                {service.owner ? (
                  <>
                    <EuiFlexItem grow={false}>
                      <FreshnessDot
                        value={service.owner.name}
                        meta={service.meta?.owner}
                        testSubject="nightshiftServiceOwnerDot"
                        dotOnly
                      />
                    </EuiFlexItem>
                    {/* The owner's own state: a suggested owner is not the same as a confirmed one. */}
                    <EuiFlexItem grow={false} data-test-subj="nightshiftServiceOwnerState">
                      <StateMark
                        state={service.owner.status === 'suggested' ? 'suggested' : 'confirmed'}
                        label={stateMarkLabel({
                          state: service.owner.status === 'suggested' ? 'suggested' : 'confirmed',
                          lastSet: service.meta?.owner?.last_set,
                        })}
                      />
                    </EuiFlexItem>
                  </>
                ) : null}
              </EuiFlexGroup>
              <LastSetLine lastSet={service.meta?.owner?.last_set} />
            </div>
          ),
        },
        {
          key: 'seenInData',
          label: i18n.translate('xpack.nightshift.serviceFlyout.seenInData', {
            defaultMessage: 'Seen in data',
          }),
          value: (
            <EuiText size="s" data-test-subj="nightshiftServiceSeenInData">
              {seenInDataLine(service.seen_in_data)}
            </EuiText>
          ),
        },
        ...(service.kind
          ? [
              {
                key: 'kind',
                label: FIELD_LABELS.kind,
                value: <EuiText size="s">{service.kind}</EuiText>,
              },
            ]
          : []),
      ]
    : [];

  const toConfirmItems = service ? reviewItemsBesidesConfirm(service) : [];
  const evidenceTab = useObjectEvidence(evidence, { service: id }, investigations);

  return (
    <ObjectFlyout
      level={level}
      onClose={onClose}
      testSubject="nightshiftServiceFlyout"
      evidence={evidenceTab.items}
      evidenceViewAll={evidenceTab.viewAll}
      tabs={tabs}
      header={{
        typeLabel: SERVICE_LABEL,
        name: id,
        badge:
          service && state ? (
            <OwnershipStateBadge
              state={state}
              lastSet={latestLastSet(service.meta)}
              seenAt={service.seen_in_data?.last_seen}
              signals={service.seen_in_data?.signals}
              tooltip={stateTooltip(service, state)}
            />
          ) : undefined,
        confirm:
          canManage && service && state !== 'confirmed' ? (
            <EuiButton
              size="s"
              fill
              iconType="check"
              onClick={() => acceptService.mutate(decisionOf(service))}
              data-test-subj="nightshiftServiceFlyoutConfirm"
            >
              {i18n.translate('xpack.nightshift.serviceFlyout.confirm', {
                defaultMessage: 'Confirm',
              })}
            </EuiButton>
          ) : undefined,
        onEdit: canManage && service ? () => setIsEditing(true) : undefined,
        onDismiss:
          canManage && service && state !== 'confirmed'
            ? () => dismissService.mutate(decisionOf(service))
            : undefined,
        api: { entity: 'service', id },
        level,
        onOpenAsMain,
        testSubject: 'nightshiftServiceFlyout',
      }}
      replaceBody={
        isLoading ? (
          <EuiLoadingSpinner size="l" />
        ) : isError || !service ? (
          <EuiCallOut
            announceOnMount
            color="warning"
            iconType="warning"
            title={i18n.translate('xpack.nightshift.serviceFlyout.notFound', {
              defaultMessage: 'Nightshift has no record of {id}',
              values: { id },
            })}
            data-test-subj="nightshiftServiceFlyoutNotFound"
          />
        ) : isEditing ? (
          <ServiceEdit service={service} onDone={() => setIsEditing(false)} />
        ) : undefined
      }
      details={
        service ? (
          <DetailsSection
            facts={keyFacts}
            missing={missingForService(service)}
            askMessage={askMissingForService(
              service.name,
              missingForService(service),
              sources.filter((source) => source !== 'person')
            )}
            toConfirm={
              toConfirmItems.length > 0 ? (
                <ToConfirmBlock
                  items={toConfirmItems}
                  canManage={canManage}
                  showService={false}
                  compact
                />
              ) : undefined
            }
          />
        ) : undefined
      }
      investigations={
        service ? (
          <InvestigationsSection filter={{ service: service.name }} total={investigations} />
        ) : undefined
      }
      knowledge={
        service ? (
          <KnowledgeSection filter={{ service: service.name }} name={service.name} />
        ) : undefined
      }
    />
  );
};
