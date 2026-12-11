/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiComboBox, EuiFormRow, type EuiComboBoxOptionOption } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core/public';
import { isEsqlAnnotationConfig } from '@kbn/event-annotation-common';
import type {
  AnnotationGroupParams,
  LensAnnotationGroupControlsProps,
  LensAnnotationGroupExtension,
} from '@kbn/lens-common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_INTERNAL_RULE_API_PATH,
  ALERTING_V2_RULE_API_PATH,
} from '@kbn/alerting-v2-constants';
import {
  ALERT_EPISODES_GROUP_ID_PREFIX,
  ALERT_EPISODES_RULE_IDS_PARAM,
  buildEpisodesDisplayQuery,
} from '../../../common/alert_episode_annotations';

/** The layer choice: the tags of the rules whose episodes the layer shows. */
const RULE_TAGS_PARAM = 'ruleTags';
/** Matches no rule: a tag no rule has shows no episodes, not all of them. */
const NO_RULE_ID = '__no_rule__';
const RULES_PAGE_SIZE = 100;
/** The rules API caps pages at 100; a few pages cover a POC's rules. */
const MAX_RULES_PAGES = 10;

const RULE_TAGS_LABEL = i18n.translate('xpack.alertingV2.alertEpisodesGroup.ruleTagsLabel', {
  defaultMessage: 'Rule tags',
});
const ALL_RULES_PLACEHOLDER = i18n.translate(
  'xpack.alertingV2.alertEpisodesGroup.allRulesPlaceholder',
  { defaultMessage: 'All rules' }
);

const getRuleTags = (params: AnnotationGroupParams | undefined): string[] => {
  const value = params?.[RULE_TAGS_PARAM];
  return Array.isArray(value) ? [...value] : [];
};

const getRuleIds = (params: AnnotationGroupParams | undefined): string[] => {
  const value = params?.[ALERT_EPISODES_RULE_IDS_PARAM];
  return Array.isArray(value) ? [...value] : [];
};

const toKqlString = (value: string): string => `"${value.replace(/["\\]/g, '\\$&')}"`;

/** IDs of the space's rules with any of the tags, through the rules API of the current space. */
const fetchRuleIdsByTags = async (http: HttpStart, tags: string[]): Promise<string[]> => {
  const filter = `metadata.tags: (${tags.map(toKqlString).join(' or ')})`;
  const ids: string[] = [];
  for (let page = 1; page <= MAX_RULES_PAGES; page++) {
    const { items, total } = await http.get<FindRulesResponse>(ALERTING_V2_RULE_API_PATH, {
      query: { filter, per_page: RULES_PAGE_SIZE, page },
    });
    ids.push(...items.map(({ id }) => id));
    if (ids.length >= total || items.length === 0) {
      break;
    }
  }
  return ids;
};

/** A multi-select of the space's rule tags; none selected shows every rule's episodes. */
const RuleTagsControl = ({
  params,
  onChange,
  getHttp,
}: LensAnnotationGroupControlsProps & { getHttp: () => Promise<HttpStart> }) => {
  const [options, setOptions] = useState<Array<EuiComboBoxOptionOption<string>>>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Shown at once: the layer only takes the choice once its annotations are resolved
  const [selected, setSelected] = useState(() => getRuleTags(params));

  useEffect(() => {
    let isCurrent = true;
    void getHttp()
      .then((http) => http.get<{ tags: string[] }>(`${ALERTING_V2_INTERNAL_RULE_API_PATH}/tags`))
      .then(({ tags }) => {
        if (isCurrent) {
          setOptions([...tags].sort().map((tag) => ({ label: tag, value: tag })));
        }
      })
      .catch(() => {})
      .finally(() => isCurrent && setIsLoading(false));
    return () => {
      isCurrent = false;
    };
  }, [getHttp]);

  return (
    <EuiFormRow label={RULE_TAGS_LABEL} display="rowCompressed" fullWidth>
      <EuiComboBox<string>
        compressed
        fullWidth
        isLoading={isLoading}
        placeholder={ALL_RULES_PLACEHOLDER}
        options={options}
        selectedOptions={selected.map((tag) => ({ label: tag, value: tag }))}
        onChange={(chosen) => {
          const tags = chosen.map(({ label }) => label);
          setSelected(tags);
          // The rules a linked dashboard scoped the layer to are not edited here, but kept
          const ruleIds = getRuleIds(params);
          const next = {
            ...(ruleIds.length > 0 ? { [ALERT_EPISODES_RULE_IDS_PARAM]: ruleIds } : {}),
            ...(tags.length > 0 ? { [RULE_TAGS_PARAM]: tags } : {}),
          };
          onChange(Object.keys(next).length > 0 ? next : undefined);
        }}
        data-test-subj="alertingV2AlertEpisodesRuleTags"
      />
    </EuiFormRow>
  );
};

/**
 * Lets each chart narrow the alert episodes library group to the rules with some tags. The group
 * stays one managed object; the layer keeps its tags and resolves them to rules when it loads, so
 * a new rule with a chosen tag shows on the next load.
 */
export const createAlertEpisodesGroupExtension = ({
  getHttp,
}: {
  getHttp: () => Promise<HttpStart>;
}): LensAnnotationGroupExtension => {
  const Controls = (props: LensAnnotationGroupControlsProps) => (
    <RuleTagsControl {...props} getHttp={getHttp} />
  );

  return {
    id: 'alertingV2.alertEpisodes',
    isApplicable: (groupId) => groupId.startsWith(ALERT_EPISODES_GROUP_ID_PREFIX),
    Controls,
    resolveAnnotations: async ({ groupId, group, params }) => {
      const tags = getRuleTags(params);
      const scopedRuleIds = getRuleIds(params);
      if (tags.length === 0 && scopedRuleIds.length === 0) {
        return group.annotations;
      }
      // The rules the layer is scoped to, and the rules with any of its tags
      const taggedRuleIds = tags.length > 0 ? await fetchRuleIdsByTags(await getHttp(), tags) : [];
      const ruleIds = [...new Set([...scopedRuleIds, ...taggedRuleIds])];
      // The same episodes query as the group's, for the space the group belongs to
      const esql = buildEpisodesDisplayQuery({
        spaceId: groupId.slice(ALERT_EPISODES_GROUP_ID_PREFIX.length),
        ruleIds: ruleIds.length > 0 ? ruleIds : [NO_RULE_ID],
      });
      return group.annotations.map((annotation) =>
        isEsqlAnnotationConfig(annotation) ? { ...annotation, query: { esql } } : annotation
      );
    },
  };
};
