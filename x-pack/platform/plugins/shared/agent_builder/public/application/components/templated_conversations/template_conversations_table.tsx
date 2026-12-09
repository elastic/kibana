/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import {
  EuiAvatar,
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFieldSearch,
  EuiFilterButton,
  EuiFilterSelectItem,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPopover,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type CriteriaWithPagination,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import moment from 'moment';
import { useDebouncedValue } from '@kbn/react-hooks';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { formatAgentBuilderErrorMessage } from '@kbn/agent-builder-browser';
import type { MetadataFieldValue } from '@kbn/agent-builder-common';
import { KibanaPageTemplate } from '@kbn/shared-ux-page-kibana-template';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type { ListConversationsResponse } from '../../../../common/http_api/conversations';
import { CONVERSATION_SEARCH_QUERY_MAX_LENGTH } from '../../../../common/constants';
import { useAgentBuilderServices } from '../../hooks/use_agent_builder_service';
import { useNavigation } from '../../hooks/use_navigation';
import { useToasts } from '../../hooks/use_toasts';
import { queryKeys } from '../../query_keys';
import { appPaths } from '../../utils/app_paths';
import type { TemplatedConversationSummary } from '../../../services/conversations/conversations_service';
import {
  buildTemplateConversationFilter,
  initialTemplateTableView,
  serializeTemplateTableView,
  writeSavedTemplateTableView,
  type TemplateTableView,
  type UpdatedWithin,
} from './template_table_query';

type TemplateConversationRow = ListConversationsResponse['results'][number];

const PAGE_SIZE_OPTIONS = [10, 25, 50];
const DEFAULT_PAGE_SIZE = 25;

const searchAriaLabel = i18n.translate(
  'xpack.agentBuilder.templatedConversations.searchAriaLabel',
  { defaultMessage: 'Search conversations' }
);
const saveViewLabel = i18n.translate('xpack.agentBuilder.templatedConversations.saveView', {
  defaultMessage: 'Save view',
});
const savedViewTitle = i18n.translate('xpack.agentBuilder.templatedConversations.viewSaved', {
  defaultMessage: 'View saved',
});
const allLabel = i18n.translate('xpack.agentBuilder.templatedConversations.filterAll', {
  defaultMessage: 'All',
});
const updatedLabel = i18n.translate('xpack.agentBuilder.templatedConversations.updatedFilter', {
  defaultMessage: 'Last updated',
});
const allTimeLabel = i18n.translate('xpack.agentBuilder.templatedConversations.allTime', {
  defaultMessage: 'All time',
});
const last24HoursLabel = i18n.translate('xpack.agentBuilder.templatedConversations.last24Hours', {
  defaultMessage: 'Last 24 hours',
});
const last7DaysLabel = i18n.translate('xpack.agentBuilder.templatedConversations.last7Days', {
  defaultMessage: 'Last 7 days',
});
const last30DaysLabel = i18n.translate('xpack.agentBuilder.templatedConversations.last30Days', {
  defaultMessage: 'Last 30 days',
});
const createdColumnLabel = i18n.translate('xpack.agentBuilder.templatedConversations.created', {
  defaultMessage: 'Created',
});
const updatedColumnLabel = i18n.translate('xpack.agentBuilder.templatedConversations.lastUpdated', {
  defaultMessage: 'Last updated',
});
const actionsColumnLabel = i18n.translate('xpack.agentBuilder.templatedConversations.actions', {
  defaultMessage: 'Actions',
});
const untitledLabel = i18n.translate('xpack.agentBuilder.templatedConversations.untitled', {
  defaultMessage: 'Untitled',
});
const createFailedTitle = i18n.translate('xpack.agentBuilder.templatedConversations.createFailed', {
  defaultMessage: 'Unable to create a conversation',
});
const updateFailedTitle = i18n.translate('xpack.agentBuilder.templatedConversations.updateFailed', {
  defaultMessage: 'Unable to update the conversation',
});
const loadFailedTitle = i18n.translate('xpack.agentBuilder.templatedConversations.loadFailed', {
  defaultMessage: 'Unable to load conversations',
});

const UPDATED_OPTIONS: Array<{ value: UpdatedWithin; label: string }> = [
  { value: 'all', label: allTimeLabel },
  { value: '24h', label: last24HoursLabel },
  { value: '7d', label: last7DaysLabel },
  { value: '30d', label: last30DaysLabel },
];

const humanize = (value: string): string =>
  value
    .split('_')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

const metadataString = (
  metadata: Record<string, MetadataFieldValue> | undefined,
  key: string
): string => {
  const value = metadata?.[key];
  return typeof value === 'string' ? value : '';
};

const metadataList = (
  metadata: Record<string, MetadataFieldValue> | undefined,
  key: string
): string[] => {
  const value = metadata?.[key];
  if (Array.isArray(value)) {
    return value.filter((item) => item.length > 0);
  }
  if (typeof value === 'string' && value.length > 0) {
    return [value];
  }
  return [];
};

const formatTimestamp = (value: string): string =>
  moment(value).locale(i18n.getLocale()).format('lll');

const severityColor = (value: string): 'success' | 'warning' | 'danger' | 'hollow' => {
  if (value === 'low') {
    return 'success';
  }
  if (value === 'medium') {
    return 'warning';
  }
  if (value === 'high' || value === 'critical') {
    return 'danger';
  }
  return 'hollow';
};

interface FilterMenuProps {
  buttonLabel: string;
  options: Array<{ value: string; label: string }>;
  selectedValue?: string;
  onSelect: (value: string | undefined) => void;
  dataTestSubj: string;
}

const FilterMenu: React.FC<FilterMenuProps> = ({
  buttonLabel,
  options,
  selectedValue,
  onSelect,
  dataTestSubj,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const selectedLabel = options.find((option) => option.value === selectedValue)?.label;

  return (
    <EuiPopover
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          onClick={() => setIsOpen((open) => !open)}
          isSelected={isOpen}
          hasActiveFilters={Boolean(selectedValue)}
          numActiveFilters={selectedValue ? 1 : 0}
          data-test-subj={dataTestSubj}
        >
          {selectedLabel ?? buttonLabel}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      aria-label={buttonLabel}
    >
      <EuiFilterSelectItem
        checked={selectedValue ? 'off' : 'on'}
        onClick={() => {
          onSelect(undefined);
          setIsOpen(false);
        }}
      >
        {allLabel}
      </EuiFilterSelectItem>
      {options.map((option) => (
        <EuiFilterSelectItem
          key={option.value}
          checked={selectedValue === option.value ? 'on' : 'off'}
          onClick={() => {
            onSelect(option.value);
            setIsOpen(false);
          }}
        >
          {option.label}
        </EuiFilterSelectItem>
      ))}
    </EuiPopover>
  );
};

interface TemplateConversationsTableProps {
  agentId: string;
  template: TemplatedConversationSummary;
}

export const TemplateConversationsTable: React.FC<TemplateConversationsTableProps> = ({
  agentId,
  template,
}) => {
  const history = useHistory();
  const location = useLocation();
  const { conversationsService } = useAgentBuilderServices();
  const { navigateToAgentBuilderUrl, createAgentBuilderUrl } = useNavigation();
  const { addErrorToast, addSuccessToast } = useToasts();
  const queryClient = useQueryClient();
  const [view, setView] = useState<TemplateTableView>(() =>
    initialTemplateTableView(template.id, location.search)
  );
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(DEFAULT_PAGE_SIZE);
  const [filterNow, setFilterNow] = useState(() => Date.now());
  const [creating, setCreating] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const debouncedSearch = useDebouncedValue(view.search.trim(), 250);

  const selectFields = useMemo(
    () =>
      template.fields.filter(
        (field) => field.input_type === 'SELECT' && (field.options?.length ?? 0) > 0
      ),
    [template.fields]
  );
  const assigneeFields = useMemo(
    () =>
      template.fields.filter((field) => field.input_type === 'USER' || field.name === 'assignees'),
    [template.fields]
  );
  const hasDescription = template.fields.some(
    (field) => field.name === 'description' && field.input_type === 'TEXT'
  );

  const filter = useMemo(
    () =>
      buildTemplateConversationFilter({
        templateId: template.id,
        selectFilters: view.selectFilters,
        updatedWithin: view.updatedWithin,
        now: filterNow,
      }),
    [filterNow, template.id, view.selectFilters, view.updatedWithin]
  );

  const { data, isLoading, isFetching, isError } = useQuery({
    queryKey: queryKeys.templatedConversations.table(template.id, {
      search: debouncedSearch,
      filter,
      page,
      perPage,
    }),
    queryFn: () =>
      conversationsService.search({
        ...(debouncedSearch ? { query: debouncedSearch } : {}),
        filter,
        page,
        perPage,
      }),
    keepPreviousData: true,
  });

  const applyView = (next: TemplateTableView) => {
    setView(next);
    setPage(1);
    if (next.updatedWithin !== view.updatedWithin) {
      setFilterNow(Date.now());
    }
    const search = serializeTemplateTableView(next);
    history.replace({ pathname: location.pathname, search: search ? `?${search}` : '' });
  };

  const openConversation = useCallback(
    (row: TemplateConversationRow) => {
      navigateToAgentBuilderUrl(
        appPaths.agent.conversations.byId({ agentId: row.agent_id, conversationId: row.id })
      );
    },
    [navigateToAgentBuilderUrl]
  );

  const patchField = useCallback(
    async (conversationId: string, field: string, value: string) => {
      const key = `${conversationId}:${field}`;
      setOverrides((current) => ({ ...current, [key]: value }));
      setPendingKey(key);
      try {
        await conversationsService.patchMetadata({
          conversationId,
          metadata: { [field]: value },
        });
        await queryClient.invalidateQueries({
          queryKey: queryKeys.templatedConversations.all,
        });
      } catch (error) {
        setOverrides((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
        addErrorToast({
          title: updateFailedTitle,
          text: formatAgentBuilderErrorMessage(error),
        });
      } finally {
        setPendingKey(null);
      }
    },
    [addErrorToast, conversationsService, queryClient]
  );

  const onCreate = async () => {
    setCreating(true);
    try {
      const created = await conversationsService.create({
        agentId,
        templateId: template.id,
        title: i18n.translate('xpack.agentBuilder.templatedConversations.newConversationTitle', {
          defaultMessage: 'New {templateName}',
          values: { templateName: template.name },
        }),
      });
      navigateToAgentBuilderUrl(
        appPaths.agent.conversations.byId({ agentId, conversationId: created.id })
      );
    } catch (error) {
      addErrorToast({
        title: createFailedTitle,
        text: formatAgentBuilderErrorMessage(error),
      });
    } finally {
      setCreating(false);
    }
  };

  const columns = useMemo((): Array<EuiBasicTableColumn<TemplateConversationRow>> => {
    const identity: EuiBasicTableColumn<TemplateConversationRow> = {
      field: 'title',
      name: template.name,
      width: '32%',
      render: (_title: string, row) => {
        const title = row.title || untitledLabel;
        const description = hasDescription ? metadataString(row.metadata, 'description') : '';
        const href = createAgentBuilderUrl(
          appPaths.agent.conversations.byId({ agentId: row.agent_id, conversationId: row.id })
        );
        return (
          <EuiFlexGroup direction="column" gutterSize="none">
            <EuiLink
              href={href}
              onClick={(event: React.MouseEvent) => {
                if (event.metaKey || event.ctrlKey) {
                  return;
                }
                event.preventDefault();
                openConversation(row);
              }}
            >
              {title}
            </EuiLink>
            <EuiText size="xs" color="subdued" className="eui-textTruncate">
              {row.id}
            </EuiText>
            {description ? (
              <EuiText size="xs" color="subdued" className="eui-textTruncate">
                {description}
              </EuiText>
            ) : null}
          </EuiFlexGroup>
        );
      },
    };

    const selectColumns: Array<EuiBasicTableColumn<TemplateConversationRow>> = selectFields.map(
      (field) => ({
        field: 'id',
        name: humanize(field.name),
        render: (_id: string, row) => {
          const stored = metadataString(row.metadata, field.name);
          const current = overrides[`${row.id}:${field.name}`] ?? stored;
          if (field.name === 'status') {
            const options = field.options ?? [];
            const withCurrent =
              current && !options.includes(current) ? [current, ...options] : options;
            return (
              <EuiSelect
                compressed
                aria-label={i18n.translate(
                  'xpack.agentBuilder.templatedConversations.fieldAriaLabel',
                  {
                    defaultMessage: '{field} for {title}',
                    values: { field: humanize(field.name), title: row.title || row.id },
                  }
                )}
                options={withCurrent.map((option) => ({
                  value: option,
                  text: humanize(option),
                }))}
                value={current}
                disabled={pendingKey === `${row.id}:${field.name}`}
                onChange={(event) => {
                  void patchField(row.id, field.name, event.target.value);
                }}
                data-test-subj={`templatedConversationField-${field.name}-${row.id}`}
              />
            );
          }
          if (!current) {
            return '—';
          }
          return (
            <EuiBadge color={field.name === 'severity' ? severityColor(current) : 'hollow'}>
              {humanize(current)}
            </EuiBadge>
          );
        },
      })
    );

    const assigneeColumns: Array<EuiBasicTableColumn<TemplateConversationRow>> = assigneeFields.map(
      (field) => ({
        field: 'id',
        name: humanize(field.name),
        render: (_id: string, row) => {
          const people = metadataList(row.metadata, field.name);
          if (people.length === 0) {
            return '—';
          }
          const visible = people.slice(0, 3);
          return (
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              {visible.map((person) => (
                <EuiFlexItem grow={false} key={person}>
                  <EuiAvatar size="s" name={person} />
                </EuiFlexItem>
              ))}
              {people.length > visible.length ? (
                <EuiFlexItem grow={false}>
                  <EuiText size="xs">{`+${people.length - visible.length}`}</EuiText>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
          );
        },
      })
    );

    return [
      identity,
      ...selectColumns,
      ...assigneeColumns,
      {
        field: 'created_at',
        name: createdColumnLabel,
        render: (value: string) => formatTimestamp(value),
      },
      {
        field: 'updated_at',
        name: updatedColumnLabel,
        render: (value: string) => formatTimestamp(value),
      },
      {
        field: 'id',
        name: actionsColumnLabel,
        width: '80px',
        render: (_id: string, row) => {
          const openLabel = i18n.translate(
            'xpack.agentBuilder.templatedConversations.openAriaLabel',
            {
              defaultMessage: 'Open {title}',
              values: { title: row.title || row.id },
            }
          );
          return (
            <EuiToolTip content={openLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="external"
                aria-label={openLabel}
                href={createAgentBuilderUrl(
                  appPaths.agent.conversations.byId({
                    agentId: row.agent_id,
                    conversationId: row.id,
                  })
                )}
                onClick={(event: React.MouseEvent) => {
                  event.preventDefault();
                  openConversation(row);
                }}
                data-test-subj={`templatedConversationOpen-${row.id}`}
              />
            </EuiToolTip>
          );
        },
      },
    ];
  }, [
    assigneeFields,
    createAgentBuilderUrl,
    hasDescription,
    openConversation,
    overrides,
    patchField,
    pendingKey,
    selectFields,
    template.name,
  ]);

  const rows = data?.results ?? [];
  const total = data?.pagination.total ?? 0;
  const newLabel = i18n.translate('xpack.agentBuilder.templatedConversations.newButton', {
    defaultMessage: 'New {templateName}',
    values: { templateName: template.name },
  });

  return (
    <KibanaPageTemplate data-test-subj="templatedConversationsPage">
      <KibanaPageTemplate.Header
        pageTitle={template.name}
        description={
          <>
            {template.description ? <div>{template.description}</div> : null}
            <FormattedMessage
              id="xpack.agentBuilder.templatedConversations.resultCount"
              defaultMessage="{count, plural, one {# conversation} other {# conversations}}"
              values={{ count: total }}
            />
          </>
        }
        rightSideItems={[
          <EuiButton
            key="new"
            iconType="plus"
            fill
            isLoading={creating}
            onClick={() => {
              void onCreate();
            }}
            data-test-subj="templatedConversationNewButton"
          >
            {newLabel}
          </EuiButton>,
        ]}
      />
      <KibanaPageTemplate.Section>
        <EuiFlexGroup gutterSize="s" alignItems="center" wrap responsive={false}>
          <EuiFlexItem grow>
            <EuiFieldSearch
              placeholder={i18n.translate(
                'xpack.agentBuilder.templatedConversations.searchPlaceholder',
                {
                  defaultMessage: 'Search {templateName}',
                  values: { templateName: template.name },
                }
              )}
              value={view.search}
              fullWidth
              incremental={false}
              maxLength={CONVERSATION_SEARCH_QUERY_MAX_LENGTH}
              aria-label={searchAriaLabel}
              onChange={(event) => applyView({ ...view, search: event.target.value })}
              data-test-subj="templatedConversationSearch"
            />
          </EuiFlexItem>
          {selectFields.map((field) => (
            <EuiFlexItem grow={false} key={field.name}>
              <FilterMenu
                buttonLabel={humanize(field.name)}
                selectedValue={view.selectFilters[field.name]}
                options={(field.options ?? []).map((option) => ({
                  value: option,
                  label: humanize(option),
                }))}
                onSelect={(value) =>
                  applyView({
                    ...view,
                    selectFilters: { ...view.selectFilters, [field.name]: value ?? '' },
                  })
                }
                dataTestSubj={`templatedConversationFilter-${field.name}`}
              />
            </EuiFlexItem>
          ))}
          <EuiFlexItem grow={false}>
            <FilterMenu
              buttonLabel={updatedLabel}
              selectedValue={view.updatedWithin === 'all' ? undefined : view.updatedWithin}
              options={UPDATED_OPTIONS.filter((option) => option.value !== 'all')}
              onSelect={(value) =>
                applyView({
                  ...view,
                  updatedWithin:
                    value === '24h' || value === '7d' || value === '30d' ? value : 'all',
                })
              }
              dataTestSubj="templatedConversationFilter-updated"
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="s"
              iconType="save"
              onClick={() => {
                writeSavedTemplateTableView(template.id, view);
                addSuccessToast({ title: savedViewTitle });
              }}
              data-test-subj="templatedConversationSaveView"
            >
              {saveViewLabel}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        {isError ? (
          <KbnDangerCallout announceOnMount title={loadFailedTitle} />
        ) : (
          <EuiBasicTable
            items={rows}
            columns={columns}
            loading={isLoading || isFetching}
            itemId="id"
            tableLayout="auto"
            tableCaption={i18n.translate('xpack.agentBuilder.templatedConversations.tableCaption', {
              defaultMessage: '{templateName} conversations',
              values: { templateName: template.name },
            })}
            data-test-subj="templatedConversationsTable"
            noItemsMessage={
              <FormattedMessage
                id="xpack.agentBuilder.templatedConversations.empty"
                defaultMessage="No conversations match these filters."
              />
            }
            pagination={{
              pageIndex: page - 1,
              pageSize: perPage,
              totalItemCount: total,
              pageSizeOptions: PAGE_SIZE_OPTIONS,
            }}
            onChange={({ page: nextPage }: CriteriaWithPagination<TemplateConversationRow>) => {
              if (!nextPage) {
                return;
              }
              setPage(nextPage.index + 1);
              setPerPage(nextPage.size);
            }}
          />
        )}
      </KibanaPageTemplate.Section>
    </KibanaPageTemplate>
  );
};
