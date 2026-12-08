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
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import {
  SERVICE_KINDS,
  type ServiceKind,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useInAppClick } from '../../components/ui/service_link';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipServices,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { PopoverSelect } from '../knowledge/popover_select';
import { FreshnessDot, LastSetLine } from './freshness';
import { KnowledgeSection } from './knowledge_card';
import {
  ObjectFlyout,
  RelatedLink,
  useEvidenceToggle,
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
import { buildEvidenceRows } from './evidence_rows';
import { evidenceSummary, stateTooltip } from './record_line';
import { OwnershipStateBadge } from './state_badge';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';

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
const ServiceEdit = ({ service, onDone }: { service: ServiceRecord; onDone: () => void }) => {
  const { data } = useOwnershipTeams();
  const { patchService } = useOwnershipApiActions();
  const [team, setTeam] = useState(service.owner?.team);
  const [kind, setKind] = useState<ServiceKind | undefined>(service.kind);
  const [telemetry, setTelemetry] = useState((service.telemetry_names ?? []).join(', '));
  const teams = (data?.teams ?? []).filter(({ status }) => status !== 'dismissed');
  return (
    <div data-test-subj="nightshiftServiceEdit">
      <EuiFormRow label={FIELD_LABELS.owner} fullWidth>
        <>
          <LastSetLine lastSet={service.meta?.owner?.last_set} />
          <PopoverSelect<string>
            fullWidth
            options={teams.map(({ slug, name }) => ({ value: slug, label: name }))}
            value={team}
            prefix={team ? undefined : FIELD_LABELS.owner}
            onChange={setTeam}
            testSubject="nightshiftServiceEditOwner"
          />
        </>
      </EuiFormRow>
      <EuiFormRow label={FIELD_LABELS.kind} fullWidth>
        <>
          <LastSetLine lastSet={service.meta?.kind?.last_set} />
          <PopoverSelect<ServiceKind>
            fullWidth
            options={SERVICE_KINDS.map((value) => ({ value, label: value }))}
            value={kind}
            prefix={kind ? undefined : FIELD_LABELS.kind}
            onChange={setKind}
            testSubject="nightshiftServiceEditKind"
          />
        </>
      </EuiFormRow>
      <EuiFormRow
        label={i18n.translate('xpack.nightshift.serviceFlyout.telemetryNames', {
          defaultMessage: 'Telemetry names (comma separated)',
        })}
        fullWidth
      >
        <>
          <LastSetLine lastSet={service.meta?.telemetry_names?.last_set} />
          <EuiFieldText
            compressed
            fullWidth
            value={telemetry}
            onChange={(event) => setTelemetry(event.target.value)}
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
              const names = telemetry
                .split(',')
                .map((name) => name.trim())
                .filter(Boolean);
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
    </div>
  );
};

const SERVICE_LABEL = i18n.translate('xpack.nightshift.serviceFlyout.type', {
  defaultMessage: 'Service',
});

/** A service, in the one object layout: owner and data as key facts, its team, knowledge, evidence. */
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
  const inAppClick = useInAppClick();
  const { data: fetched, isLoading, isError } = useOwnershipService(id);
  // What the data shows comes with the list, not with the record.
  const { data: list } = useOwnershipServices();
  const listed = list?.services.find(({ name }) => name === id);
  const seen = listed?.seen_in_data;
  const service = fetched ? { ...fetched, seen_in_data: fetched.seen_in_data ?? seen } : undefined;
  const { services: investigationCounts } = useFetchInvestigationServices();
  const { acceptService, dismissService } = useOwnershipApiActions();
  const [isEditing, setIsEditing] = useState(false);
  const evidenceState = useEvidenceToggle(level);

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
  const investigationsHref = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: `/investigations?service=${encodeURIComponent(id)}`,
  });

  const keyFacts: KeyFact[] = service
    ? [
        {
          key: 'owner',
          label: FIELD_LABELS.owner,
          value: (
            <div data-test-subj="nightshiftServiceOwner">
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                <EuiFlexItem grow={false}>
                  {service.owner ? (
                    <RelatedLink to={{ kind: 'team', id: service.owner.team }}>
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
                  <EuiFlexItem grow={false}>
                    <FreshnessDot
                      value={service.owner.name}
                      meta={service.meta?.owner}
                      testSubject="nightshiftServiceOwnerDot"
                    />
                  </EuiFlexItem>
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

  return (
    <ObjectFlyout
      level={level}
      onClose={onClose}
      testSubject="nightshiftServiceFlyout"
      evidence={evidence}
      evidenceState={evidenceState}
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
        evidenceCount: evidence.length,
        evidenceSummary: service && state ? evidenceSummary(service, state, sources) : undefined,
        onEvidence: evidenceState.reveal,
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
      keyFacts={keyFacts}
      toConfirm={
        toConfirmItems.length > 0 ? (
          <ToConfirmBlock items={toConfirmItems} canManage={canManage} showService={false} />
        ) : undefined
      }
      related={
        service ? (
          <div data-test-subj="nightshiftServiceRelated">
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false} css={{ minInlineSize: 100 }}>
                <EuiText size="s" color="subdued">
                  {i18n.translate('xpack.nightshift.serviceFlyout.team', {
                    defaultMessage: 'Team',
                  })}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem>
                {service.owner ? (
                  <RelatedLink to={{ kind: 'team', id: service.owner.team }}>
                    {service.owner.name}
                  </RelatedLink>
                ) : (
                  <EuiText size="s" color="subdued">
                    {i18n.translate('xpack.nightshift.serviceFlyout.noTeam', {
                      defaultMessage: 'None yet',
                    })}
                  </EuiText>
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="s" />
            <EuiLink
              href={investigationsHref}
              onClick={inAppClick(investigationsHref)}
              data-test-subj="nightshiftServiceInvestigations"
            >
              {i18n.translate('xpack.nightshift.serviceFlyout.investigations', {
                defaultMessage:
                  '{count, plural, =0 {Its investigations →} one {# investigation →} other {# investigations →}}',
                values: { count: investigations ?? 0 },
              })}
            </EuiLink>
          </div>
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
