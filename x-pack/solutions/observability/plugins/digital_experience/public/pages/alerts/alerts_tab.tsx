/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { AlertRuleSummary } from '../../../common/types/alerts';
import type { MobilePlatform } from '../../../common/types/applications';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { useApiClient } from '../../hooks/use_api_client';
import { useEnvironment } from '../../hooks/use_environment';
import { useAlertingRuleHrefOf } from '../../hooks/use_alerting_rule_href';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { ALERT_TEMPLATE_LABELS } from './alert_template_meta';
import { useCreateAlert } from './create_alert_context';
import { EmbeddedAlerts } from './embedded_alerts';
import { IncompleteRuleList, RecommendedAlerts } from './recommended_alerts';

/**
 * Application Alerts tab: shows active Universal Alerting episodes (with link-back views and up to
 * 5 sample sessions + replay links) and manages the application's alert rules.
 */
export function AlertsTab({
  serviceName,
  isMobile = false,
  platforms,
}: {
  serviceName: string;
  isMobile?: boolean;
  platforms?: readonly MobilePlatform[];
}) {
  const apiClient = useApiClient();
  const { alertingVTwo, notifications } = useKibanaServices();
  const { environment } = useEnvironment();
  const { available, canReadRules, canManageRules, canReadAlerts, isStatusLoading, rulesRevision } =
    useCreateAlert();

  const [rules, setRules] = useState<AlertRuleSummary[]>([]);
  const [rulesTruncated, setRulesTruncated] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);
  const [deletingRule, setDeletingRule] = useState<AlertRuleSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const rulesResponse = await apiClient.fetch('GET /internal/digital_experience/alerts', {
          params: { query: { serviceName } },
          signal,
        });
        if (!signal?.aborted) {
          setRules(rulesResponse.rules);
          setRulesTruncated(Boolean(rulesResponse.truncated));
        }
      } catch (err: unknown) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [apiClient, serviceName]
  );

  useEffect(() => {
    if (isStatusLoading || !canReadRules) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadData(controller.signal);
    return () => controller.abort();
  }, [canReadRules, isStatusLoading, loadData, rulesRevision]);

  const handleToggleEnabled = useCallback(
    async (rule: AlertRuleSummary) => {
      setTogglingRuleId(rule.id);
      try {
        const updated = await apiClient.fetch(
          'PATCH /internal/digital_experience/alerts/{ruleId}',
          {
            params: {
              path: { ruleId: rule.id },
              body: { enabled: !rule.enabled },
            },
          }
        );
        setRules((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      } catch (err: unknown) {
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.digitalExperience.alerts.tab.toggleError', {
            defaultMessage: 'Could not update alert rule',
          }),
          text: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setTogglingRuleId(null);
      }
    },
    [apiClient, notifications.toasts]
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deletingRule) {
      return;
    }
    setIsDeleting(true);
    try {
      await apiClient.fetch('DELETE /internal/digital_experience/alerts/{ruleId}', {
        params: { path: { ruleId: deletingRule.id } },
      });
      setRules((current) => current.filter((item) => item.id !== deletingRule.id));
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.digitalExperience.alerts.tab.deleteSuccess', {
          defaultMessage: 'Alert rule deleted',
        }),
      });
      setDeletingRule(null);
    } catch (err: unknown) {
      notifications.toasts.addDanger({
        title: i18n.translate('xpack.digitalExperience.alerts.tab.deleteError', {
          defaultMessage: 'Could not delete alert rule',
        }),
        text: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setIsDeleting(false);
    }
  }, [apiClient, deletingRule, notifications.toasts]);

  const ruleHrefOf = useAlertingRuleHrefOf();
  const ruleIds = useMemo(() => rules.map(({ id }) => id), [rules]);

  const ruleColumns = useMemo<Array<EuiBasicTableColumn<AlertRuleSummary>>>(
    () => [
      {
        field: 'name',
        name: i18n.translate('xpack.digitalExperience.alerts.tab.ruleNameColumn', {
          defaultMessage: 'Rule',
        }),
        render: (ruleName: string, rule: AlertRuleSummary) => (
          <div>
            <EuiLink
              href={ruleHrefOf(rule.id)}
              target="_blank"
              data-test-subj="digitalExperienceAlertRuleLink"
            >
              {ruleName}
            </EuiLink>
            {rule.description && (
              <EuiText size="xs" color="subdued">
                {rule.description}
              </EuiText>
            )}
          </div>
        ),
      },
      {
        field: 'templateId',
        name: i18n.translate('xpack.digitalExperience.alerts.tab.templateColumn', {
          defaultMessage: 'Template',
        }),
        render: (templateId: AlertRuleSummary['templateId']) =>
          templateId ? (
            <EuiBadge color="hollow">{ALERT_TEMPLATE_LABELS[templateId]}</EuiBadge>
          ) : (
            '—'
          ),
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.tab.scheduleColumn', {
          defaultMessage: 'Schedule',
        }),
        render: (rule: AlertRuleSummary) =>
          rule.lookback ? `${rule.every} / ${rule.lookback}` : rule.every,
      },
      {
        name: i18n.translate('xpack.digitalExperience.alerts.tab.groupingColumn', {
          defaultMessage: 'Grouping',
        }),
        render: (rule: AlertRuleSummary) => (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {rule.groupingFields.map((field) => (
              <EuiFlexItem key={field} grow={false}>
                <EuiBadge color="hollow">{field}</EuiBadge>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ),
      },
      {
        field: 'enabled',
        name: i18n.translate('xpack.digitalExperience.alerts.tab.enabledColumn', {
          defaultMessage: 'Enabled',
        }),
        render: (enabled: boolean, rule: AlertRuleSummary) => (
          <EuiSwitch
            label=""
            compressed
            aria-label={i18n.translate('xpack.digitalExperience.alerts.tab.toggleAriaLabel', {
              defaultMessage: 'Toggle {name}',
              values: { name: rule.name },
            })}
            checked={enabled}
            disabled={!canManageRules || togglingRuleId === rule.id}
            onChange={() => void handleToggleEnabled(rule)}
            data-test-subj={`digitalExperienceAlertRuleToggle-${rule.id}`}
          />
        ),
      },
      ...(canManageRules
        ? [
            {
              name: i18n.translate('xpack.digitalExperience.alerts.tab.actionsColumn', {
                defaultMessage: 'Actions',
              }),
              align: 'right' as const,
              render: (rule: AlertRuleSummary) => (
                <EuiToolTip
                  content={i18n.translate('xpack.digitalExperience.alerts.tab.deleteTooltip', {
                    defaultMessage: 'Delete alert rule',
                  })}
                >
                  <EuiButtonIcon
                    iconType="trash"
                    color="danger"
                    aria-label={i18n.translate(
                      'xpack.digitalExperience.alerts.tab.deleteAriaLabel',
                      {
                        defaultMessage: 'Delete {name}',
                        values: { name: rule.name },
                      }
                    )}
                    onClick={() => setDeletingRule(rule)}
                    data-test-subj={`digitalExperienceAlertRuleDelete-${rule.id}`}
                  />
                </EuiToolTip>
              ),
            },
          ]
        : []),
    ],
    [canManageRules, ruleHrefOf, togglingRuleId, handleToggleEnabled]
  );

  if (!isStatusLoading && !available) {
    return (
      <EuiEmptyPrompt
        data-test-subj="digitalExperienceAlertsUnavailable"
        iconType="bell"
        title={
          <h2>
            {i18n.translate('xpack.digitalExperience.alerts.tab.unavailableTitle', {
              defaultMessage: 'Universal Alerting is not enabled',
            })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.digitalExperience.alerts.tab.unavailableBody', {
              defaultMessage:
                'Enable Universal Alerting to create and view Digital Experience alert rules for this application.',
            })}
          </p>
        }
      />
    );
  }

  if (!isStatusLoading && !canReadRules) {
    return (
      <EuiEmptyPrompt
        data-test-subj="digitalExperienceAlertsNoPrivileges"
        iconType="lock"
        title={
          <h2>
            {i18n.translate('xpack.digitalExperience.alerts.tab.noPrivilegesTitle', {
              defaultMessage: 'You need access to Universal Alerting rules',
            })}
          </h2>
        }
        body={
          <p>
            {i18n.translate('xpack.digitalExperience.alerts.tab.noPrivilegesBody', {
              defaultMessage:
                'Viewing the alert rules of this application requires the Universal Alerting Rules Read privilege. Ask your administrator for access.',
            })}
          </p>
        }
      />
    );
  }

  if (error) {
    return (
      <LoadErrorPrompt
        data-test-subj="digitalExperienceAlertsError"
        retryDataTestSubj="digitalExperienceAlertsRetry"
        retryEbtElement="digital_experience_alerts_retry"
        title={i18n.translate('xpack.digitalExperience.alerts.tab.loadErrorTitle', {
          defaultMessage: 'Could not load alerts',
        })}
        error={error}
        onRetry={() => void loadData()}
      />
    );
  }

  const recommendations = !rulesTruncated &&
    canManageRules &&
    canReadRules &&
    !isLoading &&
    !isStatusLoading && (
      <RecommendedAlerts
        key={JSON.stringify([serviceName, environment, isMobile])}
        serviceName={serviceName}
        environment={environment}
        isMobile={isMobile}
        platforms={platforms}
        existingRules={rules}
        onCreated={(created) => setRules((current) => [...current, ...created])}
      />
    );
  const showRulesTable = rules.length > 0 || (!rulesTruncated && !recommendations);

  return (
    <div data-test-subj="digitalExperienceAlertsTab">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>
              {i18n.translate('xpack.digitalExperience.alerts.tab.heading', {
                defaultMessage: 'Alerts',
              })}
            </h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="s"
                iconType="refresh"
                isLoading={isLoading}
                onClick={() => void loadData()}
                data-test-subj="digitalExperienceAlertsRefresh"
              >
                {i18n.translate('xpack.digitalExperience.alerts.tab.refresh', {
                  defaultMessage: 'Refresh',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            {rules.length > 0 && recommendations && (
              <EuiFlexItem grow={false}>{recommendations}</EuiFlexItem>
            )}
          </EuiFlexGroup>
        </EuiFlexItem>
      </EuiFlexGroup>

      <EuiSpacer size="m" />

      <div data-test-subj="digitalExperienceActiveAlertsPanel">
        {!canReadAlerts ? (
          <EuiPanel hasBorder paddingSize="m">
            <EuiText
              size="s"
              color="subdued"
              data-test-subj="digitalExperienceActiveAlertsNoPrivileges"
            >
              <p>
                {i18n.translate('xpack.digitalExperience.alerts.tab.activeNoPrivileges', {
                  defaultMessage:
                    'Viewing alerts requires the Universal Alerting Alerts Read privilege.',
                })}
              </p>
            </EuiText>
          </EuiPanel>
        ) : rules.length === 0 ? (
          <EuiPanel hasBorder paddingSize="m">
            <EuiText size="s" color="subdued">
              <p>
                {isLoading
                  ? i18n.translate('xpack.digitalExperience.alerts.tab.activeLoading', {
                      defaultMessage: 'Checking alerts…',
                    })
                  : i18n.translate('xpack.digitalExperience.alerts.tab.activeEmpty', {
                      defaultMessage: 'No alerts for {serviceName}.',
                      values: { serviceName },
                    })}
              </p>
            </EuiText>
          </EuiPanel>
        ) : (
          alertingVTwo && <EmbeddedAlerts alertingVTwo={alertingVTwo} ruleIds={ruleIds} />
        )}
      </div>

      <EuiSpacer size="m" />

      <EuiPanel hasBorder paddingSize="m" data-test-subj="digitalExperienceAlertRulesPanel">
        {rulesTruncated && <IncompleteRuleList />}
        {rules.length === 0 && recommendations}
        {showRulesTable && (
          <>
            {rulesTruncated && <EuiSpacer size="s" />}
            <EuiTitle size="xs">
              <h3>
                {i18n.translate('xpack.digitalExperience.alerts.tab.rulesTitle', {
                  defaultMessage: 'Alert rules',
                })}
              </h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            <EuiBasicTable
              tableCaption={i18n.translate('xpack.digitalExperience.alerts.tab.rulesTableCaption', {
                defaultMessage: 'Alert rules',
              })}
              items={rules}
              columns={ruleColumns}
              loading={isLoading}
              tableLayout="auto"
              noItemsMessage={
                canManageRules
                  ? i18n.translate('xpack.digitalExperience.alerts.tab.rulesEmpty', {
                      defaultMessage:
                        'No alert rules for this application yet. Create one from here or directly from Overview KPIs, Core Web Vitals, pages, or errors.',
                    })
                  : i18n.translate('xpack.digitalExperience.alerts.tab.rulesEmptyReadOnly', {
                      defaultMessage: 'No alert rules for this application yet.',
                    })
              }
              data-test-subj="digitalExperienceAlertRulesTable"
            />
          </>
        )}
      </EuiPanel>

      {deletingRule && (
        <EuiConfirmModal
          aria-label={i18n.translate('xpack.digitalExperience.alerts.tab.deleteModalAriaLabel', {
            defaultMessage: 'Delete alert rule',
          })}
          title={i18n.translate('xpack.digitalExperience.alerts.tab.deleteModalTitle', {
            defaultMessage: 'Delete alert rule',
          })}
          onCancel={() => setDeletingRule(null)}
          onConfirm={() => void handleConfirmDelete()}
          cancelButtonText={i18n.translate('xpack.digitalExperience.alerts.tab.deleteCancel', {
            defaultMessage: 'Cancel',
          })}
          confirmButtonText={i18n.translate('xpack.digitalExperience.alerts.tab.deleteConfirm', {
            defaultMessage: 'Delete',
          })}
          buttonColor="danger"
          isLoading={isDeleting}
          data-test-subj="digitalExperienceAlertDeleteModal"
        >
          <p>
            {i18n.translate('xpack.digitalExperience.alerts.tab.deleteModalBody', {
              defaultMessage: 'Delete "{name}"? Active alerts from this rule will stop updating.',
              values: { name: deletingRule.name },
            })}
          </p>
        </EuiConfirmModal>
      )}
    </div>
  );
}
