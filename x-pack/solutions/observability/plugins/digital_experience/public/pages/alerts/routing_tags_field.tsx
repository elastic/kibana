/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiComboBox,
  EuiFlexGroup,
  EuiFormRow,
  EuiLink,
  EuiText,
  euiTextTruncateCSS,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  ALERTING_V2_ACTION_POLICIES_LOCATOR,
  ALERTING_V2_INTERNAL_ACTION_POLICY_MATCH_API_PATH,
  ALERTING_V2_INTERNAL_ACTION_POLICY_ROUTING_TAGS_API_PATH,
} from '@kbn/alerting-v2-constants';
import type { AlertingV2ActionPoliciesLocatorParams } from '@kbn/alerting-v2-plugin/public';
import type {
  ActionPolicyRoutingTagItem,
  ActionPolicyRoutingTagsResponse,
  MatchActionPoliciesResponse,
} from '@kbn/alerting-v2-schemas';
import { createObservabilityAlertingV2Host } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { useDebouncedValue } from '@kbn/react-hooks';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../common/types/alerts';
import { useKibanaServices } from '../../hooks/use_kibana_services';

type RoutingTagOption = EuiComboBoxOptionOption<ActionPolicyRoutingTagItem>;

const SEARCH_DEBOUNCE_MS = 200;
const MAX_LISTED_POLICIES = 3;

const ROUTING_TAGS_LABEL = i18n.translate(
  'xpack.digitalExperience.alerts.createFlyout.routingTagsLabel',
  { defaultMessage: 'Routing tags' }
);

const renderRoutingTagOption = (
  { label, value }: RoutingTagOption,
  _searchValue: string,
  contentClassName: string
) =>
  value ? (
    <EuiFlexGroup direction="column" gutterSize="none" className={contentClassName}>
      <EuiText size="s" css={euiTextTruncateCSS()}>
        {label}
      </EuiText>
      <EuiText size="xs" color="subdued" css={euiTextTruncateCSS()}>
        {value.policies.map(({ name }) => name).join(', ')}
      </EuiText>
    </EuiFlexGroup>
  ) : (
    <span className={contentClassName}>{label}</span>
  );

/**
 * Routing tags with suggestions from the space's action policies, and which of those policies
 * would notify for the tags picked. Users without action policy access get a plain tag input.
 */
export const RoutingTagsField = ({
  routingTags,
  onChange,
}: {
  routingTags: string[];
  onChange: (tags: string[]) => void;
}) => {
  const { http, share, alertingVTwo } = useKibanaServices();
  const { euiTheme } = useEuiTheme();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const [suggestions, setSuggestions] = useState<ActionPolicyRoutingTagItem[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [matches, setMatches] = useState<MatchActionPoliciesResponse | null>(null);

  const effectiveTags = useMemo(
    () => (routingTags.length > 0 ? routingTags : [DIGITAL_EXPERIENCE_ALERT_TAG]),
    [routingTags]
  );

  useEffect(() => {
    if (!alertingVTwo) {
      return;
    }
    const controller = new AbortController();
    setIsLoadingSuggestions(true);
    http
      .get<ActionPolicyRoutingTagsResponse>(
        ALERTING_V2_INTERNAL_ACTION_POLICY_ROUTING_TAGS_API_PATH,
        { query: { search: debouncedSearch.trim() || undefined }, signal: controller.signal }
      )
      .then(({ items }) => {
        if (!controller.signal.aborted) {
          setSuggestions(items);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingSuggestions(false);
        }
      });
    return () => controller.abort();
  }, [http, alertingVTwo, debouncedSearch]);

  useEffect(() => {
    if (!alertingVTwo) {
      return;
    }
    const controller = new AbortController();
    http
      .fetch<MatchActionPoliciesResponse>(ALERTING_V2_INTERNAL_ACTION_POLICY_MATCH_API_PATH, {
        method: 'POST',
        body: JSON.stringify({ rule: { routing_tags: effectiveTags } }),
        signal: controller.signal,
      })
      .then((response) => {
        if (!controller.signal.aborted) {
          setMatches(response);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMatches(null);
        }
      });
    return () => controller.abort();
  }, [http, alertingVTwo, effectiveTags]);

  const actionPoliciesHref = useMemo(() => {
    if (!alertingVTwo) {
      return undefined;
    }
    const host = createObservabilityAlertingV2Host(
      alertingVTwo.createAlertingV2HostApp
    ).actionPolicies;
    return share.url.locators
      .get<AlertingV2ActionPoliciesLocatorParams>(ALERTING_V2_ACTION_POLICIES_LOCATOR)
      ?.getRedirectUrl({ host });
  }, [alertingVTwo, share]);

  const options = useMemo<RoutingTagOption[]>(
    () =>
      suggestions.map((item) => ({
        label: item.tag,
        value: item,
        'data-test-subj': `digitalExperienceAlertRoutingTagOption-${item.tag}`,
        append: <EuiBadge color="hollow">{item.policy_count}</EuiBadge>,
      })),
    [suggestions]
  );

  const selectedOptions = useMemo<RoutingTagOption[]>(
    () => routingTags.map((tag) => ({ label: tag })),
    [routingTags]
  );

  const handleCreateOption = (value: string) => {
    const tag = value.trim();
    if (tag && !routingTags.includes(tag)) {
      onChange([...routingTags, tag]);
    }
  };

  const helpText = (() => {
    if (!matches) {
      return i18n.translate('xpack.digitalExperience.alerts.createFlyout.routingTagsHelp', {
        defaultMessage:
          'Action policies notify when they share one of these tags. Defaults to {tag}.',
        values: { tag: DIGITAL_EXPERIENCE_ALERT_TAG },
      });
    }
    if (matches.items.length === 0) {
      return (
        <span data-test-subj="digitalExperienceAlertRoutingNoPolicies">
          <FormattedMessage
            id="xpack.digitalExperience.alerts.createFlyout.routingNoPolicies"
            defaultMessage="No tag-matched or catch-all action policy matches these tags (expression-based policies are not evaluated here). {link}"
            values={{
              link: actionPoliciesHref ? (
                <EuiLink
                  data-test-subj="digitalExperienceHelpTextManageActionPoliciesLink"
                  href={actionPoliciesHref}
                  target="_blank"
                >
                  {i18n.translate(
                    'xpack.digitalExperience.alerts.createFlyout.manageActionPolicies',
                    { defaultMessage: 'Manage action policies' }
                  )}
                </EuiLink>
              ) : null,
            }}
          />
        </span>
      );
    }
    const labels = matches.items.map(({ action_policy: policy }) =>
      policy.enabled
        ? policy.name
        : i18n.translate('xpack.digitalExperience.alerts.createFlyout.disabledPolicyName', {
            defaultMessage: '{name} (disabled)',
            values: { name: policy.name },
          })
    );
    return (
      <span data-test-subj="digitalExperienceAlertRoutingMatchedPolicies">
        {i18n.translate('xpack.digitalExperience.alerts.createFlyout.routingMatchedPolicies', {
          defaultMessage:
            'Matches {count, plural, one {# action policy} other {# action policies}}: {names}{more, plural, =0 {} other {, and # more}}',
          values: {
            count: labels.length,
            names: labels.slice(0, MAX_LISTED_POLICIES).join(', '),
            more: Math.max(labels.length - MAX_LISTED_POLICIES, 0),
          },
        })}
      </span>
    );
  })();

  return (
    <EuiFormRow label={ROUTING_TAGS_LABEL} helpText={helpText} fullWidth>
      <EuiComboBox<ActionPolicyRoutingTagItem>
        fullWidth
        async
        isCaseSensitive
        aria-label={ROUTING_TAGS_LABEL}
        data-test-subj="digitalExperienceAlertRoutingTagsInput"
        isLoading={isLoadingSuggestions}
        options={options}
        renderOption={renderRoutingTagOption}
        rowHeight={euiTheme.base * 3}
        selectedOptions={selectedOptions}
        customOptionText={i18n.translate(
          'xpack.digitalExperience.alerts.createFlyout.routingTagsCustomOption',
          {
            defaultMessage: 'Add {searchValue} as a routing tag',
            values: { searchValue: '{searchValue}' },
          }
        )}
        onSearchChange={setSearch}
        onChange={(selected) => onChange(selected.map(({ label }) => label))}
        onCreateOption={handleCreateOption}
      />
    </EuiFormRow>
  );
};
