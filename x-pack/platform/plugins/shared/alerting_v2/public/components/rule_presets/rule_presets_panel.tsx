/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiCallOut,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { RuleTemplatesApi } from '../../services/rule_templates_api';
import { ruleTemplateKeys } from '../../hooks/query_key_factory';
import { RulePresetCard } from './rule_preset_card';

const SEARCH_LABEL = i18n.translate('xpack.alertingV2.rulePresetsPanel.searchLabel', {
  defaultMessage: 'Search templates',
});

const NO_RESULTS_TITLE = i18n.translate('xpack.alertingV2.rulePresetsPanel.noResultsTitle', {
  defaultMessage: 'No matching templates',
});

const TEMPLATES_PAGE_SIZE = 100;

interface RulePresetsPanelProps {
  onSelectPreset: (preset: RuleTemplateResponse) => void;
}

const extractIndexPattern = (baseQuery: string): string | undefined =>
  baseQuery.match(/^\s*FROM\s+([^\n|]+)/im)?.[1]?.trim();

const matchesSearch = (
  template: RuleTemplateResponse,
  indexPattern: string | undefined,
  search: string
): boolean => {
  if (!search) return true;
  const haystack = [
    template.rule.metadata.name,
    template.rule.metadata.description ?? '',
    indexPattern ?? '',
    ...(template.rule.metadata.tags ?? []),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(search);
};

/**
 * Catalog of server-resolved rule templates (Fleet-installed and plugin-provided, with space
 * settings like custom APM index patterns already applied). Picking one opens the authoring
 * flyout pre-populated from the template, which the user edits before saving.
 */
export const RulePresetsPanel: React.FC<RulePresetsPanelProps> = ({ onSelectPreset }) => {
  const ruleTemplatesApi = useService(RuleTemplatesApi);
  const [search, setSearch] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ruleTemplateKeys.list({ page: 1, perPage: TEMPLATES_PAGE_SIZE }),
    queryFn: () => ruleTemplatesApi.listRuleTemplates({ per_page: TEMPLATES_PAGE_SIZE }),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const matching = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    return (data?.items ?? [])
      .map((template) => ({
        template,
        indexPattern: extractIndexPattern(template.rule.query.base),
      }))
      .filter(({ template, indexPattern }) => matchesSearch(template, indexPattern, normalized));
  }, [data?.items, search]);

  return (
    <>
      <EuiText size="s" color="subdued">
        <p>
          <FormattedMessage
            id="xpack.alertingV2.rulePresetsPanel.description"
            defaultMessage="Start from a ready-made rule and adjust it before saving. Templates are pre-populated with your space settings and open in the rule builder so you can change the data, condition, or anything else."
          />
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFieldSearch
        fullWidth
        isClearable
        incremental
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={SEARCH_LABEL}
        aria-label={SEARCH_LABEL}
        data-test-subj="rulePresetsSearch"
      />
      <EuiSpacer size="l" />

      {isLoading ? (
        <EuiFlexGroup justifyContent="center">
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="l" data-test-subj="rulePresetsLoading" />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : isError ? (
        <EuiCallOut
          announceOnMount
          color="danger"
          iconType="alert"
          title={
            <FormattedMessage
              id="xpack.alertingV2.rulePresetsPanel.loadErrorTitle"
              defaultMessage="Failed to load rule templates"
            />
          }
          data-test-subj="rulePresetsError"
        />
      ) : matching.length === 0 ? (
        <EuiEmptyPrompt
          iconType="magnify"
          titleSize="xs"
          title={<h3>{NO_RESULTS_TITLE}</h3>}
          body={
            <EuiText size="s" color="subdued">
              {search ? (
                <FormattedMessage
                  id="xpack.alertingV2.rulePresetsPanel.noResultsBody"
                  defaultMessage="No template matches {search}."
                  values={{ search: <strong>{search}</strong> }}
                />
              ) : (
                <FormattedMessage
                  id="xpack.alertingV2.rulePresetsPanel.emptyBody"
                  defaultMessage="No rule templates are available in this space."
                />
              )}
            </EuiText>
          }
          data-test-subj="rulePresetsNoResults"
        />
      ) : (
        <EuiFlexGroup direction="column" gutterSize="s">
          {matching.map(({ template, indexPattern }) => (
            <EuiFlexItem key={template.id}>
              <RulePresetCard
                template={template}
                indexPattern={indexPattern}
                onSelect={() => onSelectPreset(template)}
              />
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
    </>
  );
};
