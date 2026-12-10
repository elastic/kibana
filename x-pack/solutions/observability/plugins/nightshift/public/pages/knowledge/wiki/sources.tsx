/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { EuiBadge, EuiToolTip, useEuiTheme, type IconType } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { SourceLogo } from './explore/explore_chrome';
import { useKibana } from '../../../hooks/use_kibana';
import { useFetchSandboxConnectors } from '../../../data/sandbox_connectors/use_fetch_sandbox_connectors';

export interface ResolvedSource {
  id: string;
  name: string;
  icon: IconType;
  /** What kind of system it is, when the name alone may not say: "PagerDuty", "HTTP". */
  type?: string;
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
      // The data scan's source: the cluster itself, no connector behind it.
      if (id === 'elasticsearch') {
        return { id, name: 'Elasticsearch', icon: 'logoElasticsearch' };
      }
      if (id === PAGERDUTY_IMPORT) {
        return {
          id,
          name: i18n.translate('xpack.nightshift.knowledge.sources.pagerdutyImport', {
            defaultMessage: 'PagerDuty import',
          }),
          icon: iconForType('.pagerduty_mcp') ?? iconForType('.pagerduty') ?? FALLBACK_ICON,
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
      // A generic HTTP connector for a vendor Kibana has a logo for: the name says which.
      const named = `${key} ${connector?.name.toLowerCase() ?? ''}`;
      const brand = named.includes('rootly')
        ? iconForType('.rootly')
        : named.includes('pagerduty')
          ? (iconForType('.pagerduty_mcp') ?? iconForType('.pagerduty'))
          : undefined;
      const typeId = connector?.connector_type_id;
      const typeTitle = typeId
        ? ((registry?.has(typeId) ? registry.get(typeId)?.actionTypeTitle : undefined) ??
          typeId.replace(/^\./, ''))
        : undefined;
      return {
        id,
        name: connector?.name ?? id,
        type:
          typeTitle && typeTitle.toLowerCase() !== connector?.name.toLowerCase()
            ? typeTitle
            : undefined,
        icon:
          (connector?.connector_type_id === '.http' ? undefined : typeIcon) ??
          nameIcon ??
          brand ??
          typeIcon ??
          FALLBACK_ICON,
      };
    },
    [connectors, iconForType, registry]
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
              <SourceLogo icon={source.icon} size={size} />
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
            title={source.name === id ? id : `${source.name} (${id})`}
            data-test-subj={`nightshiftKnowledgeSource-${id}`}
          >
            <span
              className={css`
                display: inline-flex;
                align-items: center;
                gap: 4px;
              `}
            >
              <SourceLogo icon={source.icon} />
              {source.name}
            </span>
          </EuiBadge>
        );
      })}
    </>
  );
};
