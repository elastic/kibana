/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useState } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { describeOverviewFilters } from '../../../../common/describe_overview_filters';
import { readOverviewFilters } from '../../../../common/overview_filters_param';
import {
  REPORT_TYPES,
  type ReportType,
  type ScheduledReport,
} from '../../../../common/types/scheduled_reports';
import { canManageReports, canScheduleReports } from '../../../capabilities';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REPORTS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useFormatters } from '../../../hooks/use_formatters';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useQueryParam } from '../../../hooks/use_query_param';
import { getChannelLabel, getReportChannels } from './delivery_channels';
import { describeSchedule, REPORT_TYPE_LABELS } from './describe_schedule';
import { ScheduleReportFlyout } from './schedule_report_flyout';
import { useScheduledReportActions } from './use_scheduled_report_actions';
import { useScheduledReports } from './use_scheduled_reports';

const TITLE = i18n.translate('xpack.digitalExperience.reports.scheduled.title', {
  defaultMessage: 'Scheduled reports',
});

const SCHEDULE_BUTTON_LABEL = i18n.translate(
  'xpack.digitalExperience.reports.scheduled.scheduleButton',
  { defaultMessage: 'Schedule report' }
);

const REFRESH_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.refresh', {
  defaultMessage: 'Refresh',
});

const ALL_ENVIRONMENTS = i18n.translate(
  'xpack.digitalExperience.reports.scheduled.allEnvironments',
  { defaultMessage: 'All environments' }
);

const NEVER_RUN = i18n.translate('xpack.digitalExperience.reports.scheduled.neverRun', {
  defaultMessage: 'Not run yet',
});

const EDIT_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.edit', {
  defaultMessage: 'Edit',
});
const RUN_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.run', {
  defaultMessage: 'Run now',
});
const ENABLE_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.enable', {
  defaultMessage: 'Enable',
});
const DISABLE_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.disable', {
  defaultMessage: 'Disable',
});
const DELETE_LABEL = i18n.translate('xpack.digitalExperience.reports.scheduled.delete', {
  defaultMessage: 'Delete',
});

const STATUS_BADGES: Record<string, { color: string; label: string } | undefined> = {
  completed: {
    color: 'success',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.completed', {
      defaultMessage: 'Completed',
    }),
  },
  failed: {
    color: 'danger',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.failed', {
      defaultMessage: 'Failed',
    }),
  },
  timed_out: {
    color: 'danger',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.timedOut', {
      defaultMessage: 'Timed out',
    }),
  },
  running: {
    color: 'primary',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.running', {
      defaultMessage: 'Running',
    }),
  },
  pending: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.pending', {
      defaultMessage: 'Pending',
    }),
  },
  queued: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.queued', {
      defaultMessage: 'Queued',
    }),
  },
  waiting: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.waiting', {
      defaultMessage: 'Waiting',
    }),
  },
  waiting_for_input: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.waitingForInput', {
      defaultMessage: 'Waiting for input',
    }),
  },
  waiting_for_child: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.waitingForChild', {
      defaultMessage: 'Waiting for child',
    }),
  },
  cancelled: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.cancelled', {
      defaultMessage: 'Cancelled',
    }),
  },
  skipped: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.reports.scheduled.skipped', {
      defaultMessage: 'Skipped',
    }),
  },
};

const renderRecipients = (recipients: string[]): React.ReactNode => {
  if (recipients.length <= 2) {
    return recipients.join(', ');
  }
  const summary = i18n.translate('xpack.digitalExperience.reports.scheduled.recipientsOverflow', {
    defaultMessage: '{first} (+{more})',
    values: { first: recipients[0], more: recipients.length - 1 },
  });
  return (
    <EuiToolTip content={recipients.join(', ')}>
      <span tabIndex={0}>{summary}</span>
    </EuiToolTip>
  );
};

/** Where a report goes: its recipients when it is emailed, and a line for each chat channel. */
const renderDelivery = (report: ScheduledReport): React.ReactNode => {
  const channels = getReportChannels(report);
  // A report that goes by email alone is described by its recipients, as before there were more channels.
  if (channels.length === 1 && channels[0] === 'email') {
    return renderRecipients(report.recipients);
  }
  return (
    <EuiFlexGroup direction="column" gutterSize="none" data-test-subj="scheduledReportDelivery">
      {channels.map((channel) => (
        <EuiFlexItem key={channel} grow={false}>
          <span>
            <strong>{getChannelLabel(channel)}</strong>{' '}
            {channel === 'email'
              ? renderRecipients(report.recipients)
              : channel === 'slack'
                ? (report.slack?.channel ?? report.slack?.connectorName ?? '')
                : (report.teams?.connectorName ?? '')}
          </span>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

type FlyoutState = { mode: 'create' } | { mode: 'edit'; report: ScheduledReport };

/** Lists and manages the scheduled reports of one application. */
export function ScheduledReports({ serviceName }: { serviceName: string }) {
  const {
    application,
    notifications: { toasts },
  } = useKibanaServices();
  const { formatDate } = useFormatters();
  const canManage = canManageReports(application.capabilities);
  const canSchedule = canScheduleReports(application.capabilities);
  const { available, reports, isLoading, error, refresh, patchReport, removeReport } =
    useScheduledReports(serviceName);
  const handleToggle = useCallback(
    (id: string, enabled: boolean, version?: number, previousVersion?: number) => {
      if (version === undefined || previousVersion === undefined) {
        refresh();
        return;
      }
      patchReport(id, (report) => {
        // Do not overwrite a newer snapshot from another session when replaying over a refresh.
        if (report.version !== undefined && report.version > previousVersion) {
          return {};
        }
        return {
          enabled,
          // Only advance cached version if the toggle built on the exact snapshot we hold;
          // otherwise keep the stale version so a subsequent edit hits 409 instead of overwriting.
          ...(report.version === previousVersion ? { version } : {}),
        };
      });
    },
    [patchReport, refresh]
  );
  const actions = useScheduledReportActions(serviceName, {
    onRefresh: refresh,
    onToggle: handleToggle,
    onRemove: removeReport,
  });
  const deleteModalTitleId = useGeneratedHtmlId();
  const [reportToDelete, setReportToDelete] = useState<ScheduledReport | undefined>();
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [flyout, setFlyout] = useState<FlyoutState | undefined>();

  // The link at the end of a report opens that schedule's flyout. The param is dropped once it has
  // been handled, so closing the flyout does not open it again and a reload shows the table.
  const { value: scheduleParam, setValue: setScheduleParam } = useQueryParam('schedule');
  useEffect(() => {
    if (!scheduleParam || isLoading || error) {
      return;
    }
    const linked = reports?.find(({ id }) => id === scheduleParam);
    if (linked && canSchedule) {
      setFlyout({ mode: 'edit', report: linked });
    } else if (available) {
      // Someone who follows the link from a message should learn why no flyout opened.
      toasts.addWarning(
        linked
          ? i18n.translate('xpack.digitalExperience.reports.scheduled.linkedReportNotEditable', {
              defaultMessage: 'You do not have permission to edit scheduled reports.',
            })
          : i18n.translate('xpack.digitalExperience.reports.scheduled.linkedReportNotFound', {
              defaultMessage:
                'The scheduled report from the link no longer exists. It may have been deleted.',
            })
      );
    }
    setScheduleParam(undefined);
  }, [scheduleParam, isLoading, error, available, reports, canSchedule, toasts, setScheduleParam]);

  const runRowAction = async (id: string, operation: () => Promise<void>) => {
    setPendingIds((prev) => new Set(prev).add(id));
    try {
      await operation();
    } finally {
      setPendingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  // Hide until availability is confirmed (or an error occurs) so the section doesn't flash on clusters without Workflows.
  if (available === false || (available === undefined && !error)) {
    return null;
  }

  const actionsColumn: EuiBasicTableColumn<ScheduledReport> = {
    name: i18n.translate('xpack.digitalExperience.reports.scheduled.actionsColumn', {
      defaultMessage: 'Actions',
    }),
    actions: [
      {
        name: EDIT_LABEL,
        description: EDIT_LABEL,
        icon: 'pencil',
        type: 'icon',
        isPrimary: true,
        available: () => canSchedule,
        enabled: ({ id }) => !pendingIds.has(id),
        onClick: (report) => setFlyout({ mode: 'edit', report }),
        'data-test-subj': 'digitalExperienceScheduledReportEdit',
      },
      {
        name: RUN_LABEL,
        description: RUN_LABEL,
        icon: 'play',
        type: 'icon',
        isPrimary: true,
        available: () => canSchedule,
        enabled: ({ id, enabled }) => enabled && !pendingIds.has(id),
        onClick: (report) => {
          void runRowAction(report.id, () => actions.run(report));
        },
        'data-test-subj': 'digitalExperienceScheduledReportRun',
      },
      {
        name: ({ enabled }) => (enabled ? DISABLE_LABEL : ENABLE_LABEL),
        description: ({ enabled }) => (enabled ? DISABLE_LABEL : ENABLE_LABEL),
        icon: ({ enabled }) => (enabled ? 'pause' : 'check'),
        type: 'icon',
        // Disabling does not require Actions connector execution privileges; enabling does.
        available: ({ enabled }) => canSchedule || enabled,
        enabled: ({ id }) => !pendingIds.has(id),
        onClick: (report) => {
          void runRowAction(report.id, () => actions.setEnabled(report, !report.enabled));
        },
        'data-test-subj': 'digitalExperienceScheduledReportToggle',
      },
      {
        name: DELETE_LABEL,
        description: DELETE_LABEL,
        icon: 'trash',
        color: 'danger',
        type: 'icon',
        enabled: ({ id }) => !pendingIds.has(id),
        onClick: (report) => setReportToDelete(report),
        'data-test-subj': 'digitalExperienceScheduledReportDelete',
      },
    ],
  };

  const columns: Array<EuiBasicTableColumn<ScheduledReport>> = [
    {
      field: 'name',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.nameColumn', {
        defaultMessage: 'Name',
      }),
      render: (name: string, report: ScheduledReport) =>
        canSchedule ? (
          <EuiLink
            data-test-subj="digitalExperienceScheduledReportName"
            disabled={pendingIds.has(report.id)}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.EDIT_SCHEDULED_REPORT,
              element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_EDIT,
            })}
            onClick={() => {
              if (!pendingIds.has(report.id)) {
                setFlyout({ mode: 'edit', report });
              }
            }}
          >
            {name}
          </EuiLink>
        ) : (
          <span data-test-subj="digitalExperienceScheduledReportName">{name}</span>
        ),
    },
    ...(REPORT_TYPES.length > 1
      ? [
          {
            field: 'reportType' as const,
            name: i18n.translate('xpack.digitalExperience.reports.scheduled.reportTypeColumn', {
              defaultMessage: 'Report',
            }),
            render: (reportType: ReportType) => REPORT_TYPE_LABELS[reportType] ?? reportType,
          },
        ]
      : []),
    {
      field: 'environment',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.environmentColumn', {
        defaultMessage: 'Environment',
      }),
      render: (environment: string | undefined, report: ScheduledReport) => {
        const envText = environment ? getEnvironmentLabel(environment) : ALL_ENVIRONMENTS;
        const activeFilters = describeOverviewFilters(
          readOverviewFilters(report.filters),
          report.kuery
        );
        if (activeFilters.length === 0) {
          return envText;
        }
        const badgeLabel =
          activeFilters.length === 1
            ? i18n.translate('xpack.digitalExperience.reports.scheduled.oneFilterBadge', {
                defaultMessage: '1 filter',
              })
            : i18n.translate('xpack.digitalExperience.reports.scheduled.manyFiltersBadge', {
                defaultMessage: '{count} filters',
                values: { count: activeFilters.length },
              });
        return (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
            <EuiFlexItem grow={false}>{envText}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip content={activeFilters.join(' · ')}>
                <EuiBadge
                  color="hollow"
                  tabIndex={0}
                  data-test-subj="digitalExperienceScheduledReportFilters"
                >
                  {badgeLabel}
                </EuiBadge>
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        );
      },
    },
    {
      field: 'schedule',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.scheduleColumn', {
        defaultMessage: 'Schedule',
      }),
      render: (schedule: ScheduledReport['schedule'], report: ScheduledReport) =>
        report.onlyOnRegression ? (
          // One block, as the cell lays its children out in a row.
          <div>
            <div>{describeSchedule(schedule)}</div>
            <EuiText size="xs" color="subdued" data-test-subj="scheduledReportOnlyOnRegression">
              {i18n.translate('xpack.digitalExperience.reports.scheduled.onlyOnRegression', {
                defaultMessage: 'Only when something got worse',
              })}
            </EuiText>
          </div>
        ) : (
          describeSchedule(schedule)
        ),
    },
    {
      field: 'recipients',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.deliveryColumn', {
        defaultMessage: 'Delivery',
      }),
      render: (_recipients: string[], report: ScheduledReport) => renderDelivery(report),
    },
    {
      field: 'enabled',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.statusColumn', {
        defaultMessage: 'Status',
      }),
      render: (enabled: boolean) =>
        enabled ? (
          <EuiBadge color="success">
            {i18n.translate('xpack.digitalExperience.reports.scheduled.enabled', {
              defaultMessage: 'Enabled',
            })}
          </EuiBadge>
        ) : (
          <EuiBadge color="hollow">
            {i18n.translate('xpack.digitalExperience.reports.scheduled.disabled', {
              defaultMessage: 'Disabled',
            })}
          </EuiBadge>
        ),
    },
    {
      field: 'lastRun',
      name: i18n.translate('xpack.digitalExperience.reports.scheduled.lastRunColumn', {
        defaultMessage: 'Last run',
      }),
      render: (lastRun: ScheduledReport['lastRun']) => {
        if (!lastRun) {
          return NEVER_RUN;
        }
        const badge = STATUS_BADGES[lastRun.status];
        return (
          <>
            {lastRun.startedAt && <>{formatDate(lastRun.startedAt)} </>}
            {badge && <EuiBadge color={badge.color}>{badge.label}</EuiBadge>}
          </>
        );
      },
    },
    ...(canManage ? [actionsColumn] : []),
  ];

  return (
    <div data-test-subj="digitalExperienceScheduledReports">
      <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" gutterSize="m">
        <EuiFlexItem grow={false}>
          <EuiTitle size="xs">
            <h3>{TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        {available && (
          <EuiFlexItem grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  size="s"
                  iconType="refresh"
                  isLoading={isLoading}
                  data-test-subj="digitalExperienceScheduledReportsRefresh"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RETRY_LOAD,
                    element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORTS_REFRESH,
                  })}
                  onClick={refresh}
                >
                  {REFRESH_LABEL}
                </EuiButtonEmpty>
              </EuiFlexItem>
              {canSchedule && (
                <EuiFlexItem grow={false}>
                  <EuiButton
                    size="s"
                    iconType="calendar"
                    data-test-subj="digitalExperienceScheduledReportsCreate"
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SCHEDULE_REPORT,
                      element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CREATE,
                    })}
                    onClick={() => setFlyout({ mode: 'create' })}
                  >
                    {SCHEDULE_BUTTON_LABEL}
                  </EuiButton>
                </EuiFlexItem>
              )}
            </EuiFlexGroup>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceScheduledReportsError"
          retryDataTestSubj="digitalExperienceScheduledReportsRetry"
          retryEbtElement={REPORTS_EBT_ELEMENTS.SCHEDULED_REPORTS_RETRY}
          title={i18n.translate('xpack.digitalExperience.reports.scheduled.fetchError', {
            defaultMessage: 'Could not load the scheduled reports',
          })}
          error={error}
          onRetry={refresh}
        />
      ) : (
        <EuiBasicTable
          tableCaption={TITLE}
          items={reports ?? []}
          columns={columns}
          loading={isLoading}
          noItemsMessage={
            isLoading
              ? undefined
              : canSchedule
                ? i18n.translate('xpack.digitalExperience.reports.scheduled.empty', {
                    defaultMessage:
                      'No scheduled reports for this application. Select Schedule report to create one.',
                  })
                : i18n.translate('xpack.digitalExperience.reports.scheduled.emptyReadOnly', {
                    defaultMessage: 'No scheduled reports for this application.',
                  })
          }
        />
      )}
      {flyout && (
        <ScheduleReportFlyout
          serviceName={serviceName}
          report={flyout.mode === 'edit' ? flyout.report : undefined}
          onClose={() => setFlyout(undefined)}
          onSaved={refresh}
        />
      )}
      {reportToDelete && (
        <EuiConfirmModal
          data-test-subj="digitalExperienceScheduledReportDeleteModal"
          aria-labelledby={deleteModalTitleId}
          titleProps={{ id: deleteModalTitleId }}
          title={i18n.translate('xpack.digitalExperience.reports.scheduled.deleteTitle', {
            defaultMessage: 'Delete {name}?',
            values: { name: reportToDelete.name },
          })}
          confirmButtonText={DELETE_LABEL}
          cancelButtonText={i18n.translate('xpack.digitalExperience.reports.scheduled.cancel', {
            defaultMessage: 'Cancel',
          })}
          buttonColor="danger"
          isLoading={pendingIds.has(reportToDelete.id)}
          onCancel={() => {
            if (!pendingIds.has(reportToDelete.id)) {
              setReportToDelete(undefined);
            }
          }}
          onConfirm={async () => {
            const target = reportToDelete;
            await runRowAction(target.id, () => actions.remove(target));
            setReportToDelete(undefined);
          }}
        >
          {i18n.translate('xpack.digitalExperience.reports.scheduled.deleteBody', {
            defaultMessage: 'The scheduled report will be deleted and no longer sent.',
          })}
        </EuiConfirmModal>
      )}
    </div>
  );
}
