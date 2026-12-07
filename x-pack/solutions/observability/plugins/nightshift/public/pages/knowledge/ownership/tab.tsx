/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiSpacer,
  EuiText,
  EuiTitle,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { ServiceLink } from '../../../components/ui/service_link';
import { TeamLink } from '../../../components/ui/team_link';
import { SuggestedBadge } from '../../../components/ui/ownership_evidence';
import { useFetchInvestigationServices } from '../../../data/investigations/use_fetch_investigation_services';
import { PopoverSelect } from '../popover_select';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';
import { useKibana } from '../../../hooks/use_kibana';
import {
  buildServiceRows,
  clearSuggestions,
  filterServiceRows,
  type OwnershipFilter,
  type ServiceRow,
} from './build_service_rows';

const FILTER_LABELS: Record<OwnershipFilter, string> = {
  all: i18n.translate('xpack.nightshift.ownershipTab.filterAll', { defaultMessage: 'All' }),
  no_owner: i18n.translate('xpack.nightshift.ownershipTab.filterNoOwner', {
    defaultMessage: 'No owner',
  }),
  suggested: i18n.translate('xpack.nightshift.ownershipTab.filterSuggested', {
    defaultMessage: 'Suggested',
  }),
  conflict: i18n.translate('xpack.nightshift.ownershipTab.filterConflict', {
    defaultMessage: 'Conflicts',
  }),
  confirmed: i18n.translate('xpack.nightshift.ownershipTab.filterConfirmed', {
    defaultMessage: 'Confirmed',
  }),
};

const FILTERS: OwnershipFilter[] = ['all', 'no_owner', 'suggested', 'conflict', 'confirmed'];

const StatusBadge = ({
  status,
  team,
  service,
}: {
  status: 'suggested' | 'confirmed';
  team: string;
  service: string;
}) =>
  status === 'confirmed' ? (
    <EuiBadge color="success">{FILTER_LABELS.confirmed}</EuiBadge>
  ) : (
    <SuggestedBadge team={team} service={service} />
  );

/** Picks a team for one or several services. */
const SetOwnerModal = ({
  services,
  teams,
  onApply,
  onClose,
}: {
  services: string[];
  teams: Array<{ slug: string; name: string }>;
  onApply: (team: string) => Promise<void>;
  onClose: () => void;
}) => {
  const [team, setTeam] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  return (
    <EuiModal onClose={onClose} data-test-subj="nightshiftOwnershipSetOwnerModal">
      <EuiModalHeader>
        <EuiModalHeaderTitle>
          {services.length === 1
            ? i18n.translate('xpack.nightshift.ownershipTab.setOwnerOne', {
                defaultMessage: 'Set the owner of {service}',
                values: { service: services[0] },
              })
            : i18n.translate('xpack.nightshift.ownershipTab.setOwnerMany', {
                defaultMessage: 'Set the owner of {count} services',
                values: { count: services.length },
              })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <PopoverSelect<string>
          fullWidth
          options={teams.map(({ slug, name }) => ({ value: slug, label: name }))}
          value={team || undefined}
          prefix={
            team
              ? undefined
              : i18n.translate('xpack.nightshift.ownershipTab.chooseTeam', {
                  defaultMessage: 'Choose a team',
                })
          }
          onChange={setTeam}
          ariaLabel={i18n.translate('xpack.nightshift.ownershipTab.team', {
            defaultMessage: 'Team',
          })}
          testSubject="nightshiftOwnershipSetOwnerSelect"
        />
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onClose}>
          {i18n.translate('xpack.nightshift.ownershipTab.cancel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isDisabled={!team}
          isLoading={isApplying}
          data-test-subj="nightshiftOwnershipSetOwnerApply"
          onClick={async () => {
            setIsApplying(true);
            await onApply(team);
            setIsApplying(false);
            onClose();
          }}
        >
          {i18n.translate('xpack.nightshift.ownershipTab.apply', { defaultMessage: 'Set owner' })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};

/**
 * Who owns which service, for all services at once: the ones teams own and the ones
 * investigations concern. This is where a person settles suggestions and conflicts in bulk.
 */
export const OwnershipTab = () => {
  const { nightshift } = useKibana().services.application.capabilities;
  const { canManage } = getNightshiftCapabilities(nightshift);
  const { data } = useTeams();
  const { services: investigationServices } = useFetchInvestigationServices();
  const { setServiceOwner, confirmService } = useOwnershipActions();
  const [filter, setFilter] = useState<OwnershipFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ServiceRow[]>([]);
  const [settingFor, setSettingFor] = useState<string[]>();

  const teams = data?.teams ?? [];
  const allRows = useMemo(
    () => buildServiceRows({ teams, investigationServices }),
    [teams, investigationServices]
  );
  const rows = useMemo(() => filterServiceRows(allRows, filter, query), [allRows, filter, query]);
  const counts = useMemo(() => {
    const byState: Record<string, number> = { all: allRows.length };
    for (const entry of allRows) {
      byState[entry.state] = (byState[entry.state] ?? 0) + 1;
    }
    return byState;
  }, [allRows]);
  const acceptable = clearSuggestions(rows);

  const columns: Array<EuiBasicTableColumn<ServiceRow>> = [
    {
      field: 'service',
      name: i18n.translate('xpack.nightshift.ownershipTab.service', { defaultMessage: 'Service' }),
      render: (service: string) => <ServiceLink service={service} />,
    },
    {
      field: 'owners',
      name: i18n.translate('xpack.nightshift.ownershipTab.owner', { defaultMessage: 'Owner' }),
      render: (_owners: unknown, entry: ServiceRow) =>
        entry.owners.length === 0 ? (
          <EuiText size="s" color="subdued">
            {FILTER_LABELS.no_owner}
          </EuiText>
        ) : (
          <EuiFlexGroup direction="column" gutterSize="xs">
            {entry.owners.map((owner) => (
              <EuiFlexGroup key={owner.team} gutterSize="s" alignItems="center" responsive={false}>
                <EuiFlexItem grow={false}>
                  <TeamLink slug={owner.team} name={owner.teamName} />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <StatusBadge status={owner.status} team={owner.team} service={entry.service} />
                </EuiFlexItem>
                {canManage && owner.status === 'suggested' ? (
                  <EuiFlexItem grow={false}>
                    <EuiButtonIcon
                      iconType="check"
                      color="success"
                      aria-label={i18n.translate('xpack.nightshift.ownershipTab.confirmAria', {
                        defaultMessage: 'Confirm {team} as owner of {service}',
                        values: { team: owner.teamName, service: entry.service },
                      })}
                      onClick={() =>
                        confirmService.mutate({ team: owner.team, service: entry.service })
                      }
                    />
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
            ))}
          </EuiFlexGroup>
        ),
    },
    {
      field: 'investigations',
      name: i18n.translate('xpack.nightshift.ownershipTab.investigations', {
        defaultMessage: 'Investigations',
      }),
      width: '130px',
      align: 'right',
      render: (count: number) => count || '—',
    },
    {
      field: 'service',
      name: '',
      width: '120px',
      render: (service: string) =>
        canManage ? (
          <EuiButtonEmpty
            size="xs"
            iconType="pencil"
            onClick={() => setSettingFor([service])}
            data-test-subj={`nightshiftOwnershipSetOwner-${service}`}
          >
            {i18n.translate('xpack.nightshift.ownershipTab.setOwner', {
              defaultMessage: 'Set owner',
            })}
          </EuiButtonEmpty>
        ) : null,
    },
  ];

  return (
    <div data-test-subj="nightshiftOwnershipTab">
      <EuiTitle size="s">
        <h2>
          {i18n.translate('xpack.nightshift.ownershipTab.title', {
            defaultMessage: 'Service ownership',
          })}
        </h2>
      </EuiTitle>
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m" alignItems="center" wrap responsive={false}>
        <EuiFlexItem>
          <EuiFieldSearch
            compressed
            fullWidth
            placeholder={i18n.translate('xpack.nightshift.ownershipTab.search', {
              defaultMessage: 'Search services or teams',
            })}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            isClearable
            data-test-subj="nightshiftOwnershipSearch"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend={i18n.translate('xpack.nightshift.ownershipTab.filterLegend', {
              defaultMessage: 'Show services',
            })}
            buttonSize="compressed"
            idSelected={filter}
            options={FILTERS.map((id) => ({
              id,
              label: `${FILTER_LABELS[id]} ${counts[id] ?? 0}`,
              'data-test-subj': `nightshiftOwnershipFilter-${id}`,
            }))}
            onChange={(id) => setFilter(id as OwnershipFilter)}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {canManage && (selected.length > 0 || acceptable.length > 0) ? (
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
          {selected.length > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                iconType="pencil"
                onClick={() => setSettingFor(selected.map(({ service }) => service))}
                data-test-subj="nightshiftOwnershipBulkSetOwner"
              >
                {i18n.translate('xpack.nightshift.ownershipTab.bulkSetOwner', {
                  defaultMessage: 'Set owner of {count} selected',
                  values: { count: selected.length },
                })}
              </EuiButton>
            </EuiFlexItem>
          ) : null}
          {acceptable.length > 0 ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                iconType="checkCircleFill"
                onClick={async () => {
                  for (const entry of acceptable) {
                    await confirmService.mutateAsync({
                      team: entry.owners[0].team,
                      service: entry.service,
                    });
                  }
                }}
                data-test-subj="nightshiftOwnershipAcceptAll"
              >
                {i18n.translate('xpack.nightshift.ownershipTab.acceptAll', {
                  defaultMessage: 'Accept {count} clear suggestions',
                  values: { count: acceptable.length },
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}
      <EuiSpacer size="s" />
      <EuiBasicTable<ServiceRow>
        tableCaption={i18n.translate('xpack.nightshift.ownershipTab.caption', {
          defaultMessage: 'Services and their owners',
        })}
        items={rows}
        itemId="key"
        columns={columns}
        selection={
          canManage
            ? {
                onSelectionChange: setSelected,
                selectable: () => true,
                selectableMessage: () => '',
              }
            : undefined
        }
        noItemsMessage={i18n.translate('xpack.nightshift.ownershipTab.empty', {
          defaultMessage: 'No services match',
        })}
        data-test-subj="nightshiftOwnershipTable"
      />
      {settingFor ? (
        <SetOwnerModal
          services={settingFor}
          teams={teams}
          onClose={() => setSettingFor(undefined)}
          onApply={async (team) => {
            for (const service of settingFor) {
              await setServiceOwner.mutateAsync({ service, team });
            }
            setSelected([]);
          }}
        />
      ) : null}
    </div>
  );
};
