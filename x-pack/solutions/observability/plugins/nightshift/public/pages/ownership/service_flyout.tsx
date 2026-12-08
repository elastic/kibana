/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiLink,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import {
  SERVICE_KINDS,
  type ServiceKind,
  type ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { SERVICE_FLYOUT_PARAM } from '../../common/ownership_urls';
import { useInAppClick } from '../../components/ui/service_link';
import { TeamLink } from '../../components/ui/team_link';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipServices,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { useKibana } from '../../hooks/use_kibana';
import { PopoverSelect } from '../knowledge/popover_select';
import { ManageWithApiButton } from './api_flyout';
import { FreshnessDot, LastSetLine, ago } from './freshness';
import { KnowledgeCard } from './knowledge_card';
import { useUrlParams } from './list_controls';
import {
  latestLastSet,
  serviceReviewItems,
  serviceSources,
  serviceState,
  type KnownState,
} from './ownership_model';
import { describeSignals } from './seen_in_data';
import { buildEvidenceRows } from './evidence_rows';
import { EvidenceSection } from './evidence_section';
import { ConfirmButton } from './record_header_actions';
import { recordLine } from './record_line';
import { OwnershipStateBadge } from './state_badge';
import { FIELD_LABELS, ToConfirmBlock } from './to_confirm';

const NOT_IN_TELEMETRY = i18n.translate('xpack.nightshift.serviceFlyout.notInTelemetry', {
  defaultMessage: 'Not seen in telemetry',
});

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

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
    <EuiFlexItem grow={false} css={{ minInlineSize: 90 }}>
      <EuiText size="s" color="subdued">
        {label}
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem>{children}</EuiFlexItem>
  </EuiFlexGroup>
);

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

export const ServiceFlyout = ({ id, onClose }: { id: string; onClose: () => void }) => {
  const titleId = useGeneratedHtmlId();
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

  const investigations = investigationCounts.find(
    (entry) => entry.service.trim().toLowerCase() === id.trim().toLowerCase()
  )?.count;
  const telemetryNames = service?.telemetry_names ?? [];
  const apmHref = (name: string) =>
    application.getUrlForApp('apm', { path: `/services/${encodeURIComponent(name)}/overview` });

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus={false}
      aria-labelledby={titleId}
      data-test-subj="nightshiftServiceFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiText size="xs" color="subdued">
          {i18n.translate('xpack.nightshift.serviceFlyout.eyebrow', {
            defaultMessage: 'Services',
          })}
        </EuiText>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiTitle size="s">
              <h2 id={titleId}>{id}</h2>
            </EuiTitle>
          </EuiFlexItem>
          {service ? (
            <EuiFlexItem grow={false}>
              <OwnershipStateBadge
                state={serviceState(service) as KnownState}
                lastSet={latestLastSet(service.meta)}
                seenAt={service.seen_in_data?.last_seen}
                signals={service.seen_in_data?.signals}
              />
            </EuiFlexItem>
          ) : null}
          {service?.kind ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="default">{service.kind}</EuiBadge>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
        {service && recordLine(service) ? (
          <EuiText size="xs" color="subdued" data-test-subj="nightshiftRecordLine">
            {recordLine(service)}
          </EuiText>
        ) : null}
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" responsive={false}>
          {canManage && service && serviceState(service) !== 'confirmed' ? (
            <EuiFlexItem grow={false}>
              <ConfirmButton
                label={i18n.translate('xpack.nightshift.serviceFlyout.confirm', {
                  defaultMessage: 'Confirm',
                })}
                onConfirm={() => acceptService.mutate(decisionOf(service))}
                onDismiss={() => dismissService.mutate(decisionOf(service))}
                testSubject="nightshiftServiceFlyout"
              />
            </EuiFlexItem>
          ) : null}
          {canManage && service ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                iconType="pencil"
                onClick={() => setIsEditing(true)}
                data-test-subj="nightshiftServiceEditButton"
              >
                {i18n.translate('xpack.nightshift.serviceFlyout.edit', { defaultMessage: 'Edit' })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            <ManageWithApiButton target={{ entity: 'service', id }} />
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isLoading ? (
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
        ) : (
          <>
            <ToConfirmBlock
              items={reviewItemsBesidesConfirm(service)}
              canManage={canManage}
              showService={false}
            />
            <EuiSpacer size="m" />
            <Row label={FIELD_LABELS.owner}>
              <div data-test-subj="nightshiftServiceOwner">
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                  <EuiFlexItem grow={false}>
                    {service.owner ? (
                      <TeamLink slug={service.owner.team} name={service.owner.name} />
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
            </Row>
            <EuiSpacer size="s" />
            <Row
              label={i18n.translate('xpack.nightshift.serviceFlyout.seenInData', {
                defaultMessage: 'Seen in data',
              })}
            >
              <EuiText size="s" data-test-subj="nightshiftServiceSeenInData">
                {service.seen_in_data?.signals && service.seen_in_data.signals.length > 0
                  ? i18n.translate('xpack.nightshift.serviceFlyout.seenSummary', {
                      defaultMessage: 'Seen in {where}',
                      values: { where: describeSignals(service.seen_in_data.signals) },
                    })
                  : i18n.translate('xpack.nightshift.serviceFlyout.notInData', {
                      defaultMessage: 'Not in service.name in the last 7 days',
                    })}
              </EuiText>
            </Row>
            <EuiSpacer size="s" />
            <Row
              label={i18n.translate('xpack.nightshift.serviceFlyout.telemetry', {
                defaultMessage: 'Telemetry',
              })}
            >
              <div data-test-subj="nightshiftServiceTelemetry">
                {telemetryNames.length === 0 ? (
                  <EuiText size="s" color="subdued">
                    {NOT_IN_TELEMETRY}
                  </EuiText>
                ) : (
                  telemetryNames.map((name) => (
                    <EuiFlexGroup key={name} gutterSize="s" responsive={false} alignItems="center">
                      <EuiFlexItem grow={false}>
                        <EuiText size="s">
                          <code>service.name {name}</code>
                        </EuiText>
                      </EuiFlexItem>
                      <EuiFlexItem grow={false}>
                        <EuiLink
                          href={apmHref(name)}
                          onClick={inAppClick(apmHref(name))}
                          data-test-subj={`nightshiftServiceViewInApm-${name}`}
                        >
                          {i18n.translate('xpack.nightshift.serviceFlyout.viewInApm', {
                            defaultMessage: 'View in APM',
                          })}
                        </EuiLink>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  ))
                )}
              </div>
            </Row>
            <EuiSpacer size="s" />
            <Row
              label={i18n.translate('xpack.nightshift.serviceFlyout.seenIn', {
                defaultMessage: 'Seen in',
              })}
            >
              <EuiFlexGroup
                gutterSize="xs"
                wrap
                responsive={false}
                alignItems="center"
                data-test-subj="nightshiftServiceSeenIn"
              >
                {serviceSources(service).map((source) => (
                  <EuiFlexItem grow={false} key={source}>
                    <EuiBadge color="hollow">{source}</EuiBadge>
                  </EuiFlexItem>
                ))}
                {investigations ? (
                  <EuiFlexItem grow={false}>
                    <EuiBadge color="hollow">
                      {i18n.translate('xpack.nightshift.serviceFlyout.investigations', {
                        defaultMessage:
                          '{count, plural, one {# investigation} other {# investigations}}',
                        values: { count: investigations },
                      })}
                    </EuiBadge>
                  </EuiFlexItem>
                ) : null}
                {service.last_seen_at ? (
                  <EuiFlexItem grow={false}>
                    <EuiText size="xs" color="subdued">
                      {ago(service.last_seen_at)}
                    </EuiText>
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
            </Row>
            <EuiSpacer size="m" />
            <KnowledgeCard filter={{ service: service.name }} />
            <EuiSpacer size="m" />
            <EvidenceSection
              rows={buildEvidenceRows({
                record: service,
                meta: service.meta,
                suggestions: service.suggestions,
                seen: service.seen_in_data,
                service: service.name,
                investigations,
                wiki: listed?.wiki_evidence,
              })}
            />
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

/** Opens the flyout for `?service=<id>` on whichever page hosts it, and closes it by removing it. */
export const ServiceFlyoutFromUrl = () => {
  const { params, set } = useUrlParams();
  const id = params.get(SERVICE_FLYOUT_PARAM);
  return id ? (
    <ServiceFlyout key={id} id={id} onClose={() => set({ [SERVICE_FLYOUT_PARAM]: undefined })} />
  ) : null;
};
