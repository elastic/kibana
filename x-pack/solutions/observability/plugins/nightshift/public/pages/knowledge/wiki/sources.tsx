/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiBadge, EuiIcon, EuiToolTip, useEuiTheme, type IconType } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { useKibana } from '../../../hooks/use_kibana';
import { FilterPopover } from '../../../components/ui/filter_popover';
import { useFetchSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';

export interface ResolvedSource {
  id: string;
  name: string;
  icon: IconType;
}

const PERSON = 'person';
const PAGERDUTY_IMPORT = 'pagerduty-import';
/** Slack tool calls, not a connector. */
const SLACK = 'slack';
const FALLBACK_ICON: IconType = 'plugs';

/** Logos EUI has for systems whose connector type Kibana may not register. */
const NAME_ICONS: Array<{ match: string; icon: IconType }> = [
  { match: 'github', icon: 'logoGithub' },
  { match: 'slack', icon: 'logoSlack' },
  { match: 'kibana', icon: 'logoKibana' },
  { match: 'elasticsearch', icon: 'logoElasticsearch' },
];

/**
 * Turns a source id from an entry into a name and a logo: a person, the PagerDuty import, or one of
 * the space's connectors, with Kibana's own icon for its connector type where there is one.
 */
export const useSourceResolver = (): ((id: string) => ResolvedSource) => {
  const { triggersActionsUi } = useKibana().services;
  const { data } = useFetchSandboxConnectors();
  const connectors = useMemo(() => data?.connectors ?? [], [data]);
  const registry = triggersActionsUi?.actionTypeRegistry;

  const iconForType = useCallback(
    (typeId: string): IconType | undefined => {
      const spec = ConnectorIconsMap.get(typeId);
      if (spec) {
        return spec;
      }
      const model = registry?.has(typeId) ? registry.get(typeId) : undefined;
      return model?.iconClass;
    },
    [registry]
  );

  return useCallback(
    (id: string): ResolvedSource => {
      if (id === PERSON) {
        return {
          id,
          name: i18n.translate('xpack.nightshift.knowledge.sources.person', {
            defaultMessage: 'A person',
          }),
          icon: 'user',
        };
      }
      if (id === SLACK) {
        return { id, name: 'Slack', icon: 'logoSlack' };
      }
      if (id === PAGERDUTY_IMPORT) {
        return {
          id,
          name: i18n.translate('xpack.nightshift.knowledge.sources.pagerdutyImport', {
            defaultMessage: 'PagerDuty import',
          }),
          icon: iconForType('.pagerduty') ?? FALLBACK_ICON,
        };
      }
      const key = id.toLowerCase();
      const connector = connectors.find(
        (candidate) => candidate.id === id || candidate.name.toLowerCase() === key
      );
      const typeIcon = connector ? iconForType(connector.connector_type_id) : undefined;
      // A generic HTTP connector says nothing about the system behind it; its name often does.
      const nameIcon = NAME_ICONS.find(({ match }) =>
        `${key} ${connector?.name.toLowerCase() ?? ''}`.includes(match)
      )?.icon;
      const pagerduty = key.includes('pagerduty') ? iconForType('.pagerduty') : undefined;
      return {
        id,
        name: connector?.name ?? id,
        icon:
          (connector?.connector_type_id === '.http' ? undefined : typeIcon) ??
          nameIcon ??
          pagerduty ??
          typeIcon ??
          FALLBACK_ICON,
      };
    },
    [connectors, iconForType]
  );
};

/** One logo per source, each named on hover. Renders nothing when an entry has no sources yet. */
export const SourceLogos = ({
  sources,
  size = 'm',
}: {
  sources: string[] | undefined;
  size?: 's' | 'm';
}) => (sources && sources.length > 0 ? <SourceLogoRow sources={sources} size={size} /> : null);

const SourceLogoRow = ({ sources, size }: { sources: string[]; size: 's' | 'm' }) => {
  const { euiTheme } = useEuiTheme();
  const resolve = useSourceResolver();
  return (
    <span
      data-test-subj="nightshiftKnowledgeSources"
      className={css`
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: ${euiTheme.size.s};
      `}
    >
      {sources.map((id) => {
        const source = resolve(id);
        return (
          <EuiToolTip key={id} content={source.name} disableScreenReaderOutput>
            <span
              tabIndex={0}
              aria-label={source.name}
              data-test-subj={`nightshiftKnowledgeSource-${id}`}
              className={css`
                display: inline-flex;
              `}
            >
              <EuiIcon type={source.icon} size={size} aria-hidden />
            </span>
          </EuiToolTip>
        );
      })}
    </span>
  );
};

/** Sources by name, for the entry's Sources section. */
export const SourceBadges = ({ sources }: { sources: string[] }) => {
  const resolve = useSourceResolver();
  return (
    <>
      {sources.map((id) => {
        const source = resolve(id);
        return (
          <EuiBadge
            key={id}
            color="hollow"
            iconType={source.icon}
            title={source.name === id ? id : `${source.name} (${id})`}
            data-test-subj={`nightshiftKnowledgeSource-${id}`}
          >
            {source.name}
          </EuiBadge>
        );
      })}
    </>
  );
};

/** The Source filter: every source the entries name, with how many entries cite each. */
export const SourceFilter = ({
  nodes,
  selected,
  onChange,
}: {
  nodes: Array<{ sources?: string[] }>;
  selected: string[];
  onChange: (sources: string[]) => void;
}) => {
  const resolve = useSourceResolver();
  const counts: Record<string, number> = {};
  for (const node of nodes) {
    for (const source of node.sources ?? []) {
      counts[source] = (counts[source] ?? 0) + 1;
    }
  }
  for (const source of selected) {
    counts[source] = counts[source] ?? 0;
  }
  const options = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  // Nothing to filter by until the stores record where entries came from.
  if (options.length === 0) {
    return null;
  }
  return (
    <FilterPopover<string>
      label={i18n.translate('xpack.nightshift.knowledge.filter.source', {
        defaultMessage: 'Source',
      })}
      options={options}
      selected={selected}
      counts={counts}
      getLabel={(id) => resolve(id).name}
      getPrepend={(id) => <EuiIcon type={resolve(id).icon} aria-hidden />}
      onChange={onChange}
      testSubject="nightshiftKnowledgeSource"
    />
  );
};

/** The Team filter: a team, the services it owns and everything linked to them. */
export const TeamFilter = ({
  teams,
  counts,
  selected,
  onChange,
}: {
  teams: Array<{ slug: string; name: string }>;
  counts: Record<string, number>;
  selected: string[];
  onChange: (slugs: string[]) => void;
}) => {
  const names = new Map(teams.map((team) => [team.slug, team.name]));
  const options = [...teams].sort((a, b) => a.name.localeCompare(b.name)).map((team) => team.slug);
  return (
    <FilterPopover<string>
      label={i18n.translate('xpack.nightshift.knowledge.filter.team', {
        defaultMessage: 'Team',
      })}
      options={options}
      selected={selected}
      counts={counts}
      getLabel={(slug) => names.get(slug) ?? slug}
      getPrepend={() => <EuiIcon type="users" aria-hidden />}
      onChange={onChange}
      testSubject="nightshiftKnowledgeTeam"
    />
  );
};
