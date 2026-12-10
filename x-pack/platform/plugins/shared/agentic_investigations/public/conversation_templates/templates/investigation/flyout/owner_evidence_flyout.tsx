/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiHorizontalRule,
  EuiLink,
  EuiListGroup,
  EuiListGroupItem,
  EuiPortal,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { InvestigationSuggestedTeam } from '../../../../../common';
import { getTeamProvider } from '../../../../investigations/team_provider';
import { evidenceParts } from './suggested_team_evidence';

const OPEN_TEAM = (name: string) =>
  i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.openTeam', {
    defaultMessage: 'Open {name}',
    values: { name },
  });

/** The team's name; a link to the team itself, in a flyout over this one, when the page can open it. */
const TeamLink = ({
  team,
  name,
  testSubject,
}: {
  team: string;
  name: string;
  testSubject: string;
}) => {
  const open = getTeamProvider()?.openObject;
  return open ? (
    <EuiLink onClick={() => open({ kind: 'team', id: team })} data-test-subj={testSubject}>
      {name}
    </EuiLink>
  ) : (
    <>{name}</>
  );
};

const TITLE = i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.title', {
  defaultMessage: 'Ownership evidence',
});

const boxCss = css`
  border: 1px solid #d3dae6;
  border-radius: 6px;
  padding: 12px;
`;

/**
 * How the evidence flyout sits relative to the investigation: `side` (default) inherits the
 * investigation's session and opens beside it; `replace` starts a history entry that Back
 * returns from (hides the investigation until then).
 */
export type OwnerEvidenceOpenMode = 'side' | 'replace';

/**
 * Evidence for a suggested owner: why a team may own a service, with Accept / Reject. Opens as a
 * child beside the investigation by default (`mode="side"`); pass `mode="replace"` to navigate
 * history instead. Other candidates switch the body in place.
 */
export const OwnerEvidenceFlyout: React.FC<{
  service: string;
  suggestions: InvestigationSuggestedTeam[];
  initialTeam: string;
  role: 'responsible' | 'affected';
  canDecide: boolean;
  isBusy?: boolean;
  /** @default 'side' */
  mode?: OwnerEvidenceOpenMode;
  onAccept: (team: string) => void;
  onReject: (team: string) => void;
  onClose: () => void;
}> = ({
  service,
  suggestions,
  initialTeam,
  role,
  canDecide,
  isBusy,
  mode = 'side',
  onAccept,
  onReject,
  onClose,
}) => {
  const titleId = useGeneratedHtmlId({ prefix: 'investigationOwnerEvidenceTitle' });
  const [team, setTeam] = useState(initialTeam);
  const suggestion = useMemo(
    () => suggestions.find((item) => item.team === team) ?? suggestions[0],
    [suggestions, team]
  );

  useEffect(() => {
    if (!suggestion) {
      onClose();
    }
  }, [suggestion, onClose]);

  if (!suggestion) {
    return null;
  }

  const { system, url, quote, summary, hasDetail } = evidenceParts(suggestion);
  const others = suggestions.filter((item) => item.team !== suggestion.team);
  const acceptLabel =
    role === 'responsible'
      ? i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.makeResponsible', {
          defaultMessage: 'Make {team} responsible',
          values: { team: suggestion.name },
        })
      : i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.confirmOwner', {
          defaultMessage: 'Confirm owner',
        });
  const rejectLabel =
    role === 'responsible'
      ? i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.notTheirs', {
          defaultMessage: 'Not their service',
        })
      : i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.notImpacted', {
          defaultMessage: 'Not impacted',
        });

  // Portalled out of the investigation tree: inherit the active session for a side child, or
  // start + shared historyKey to replace the investigation until Back.
  const sessionProps =
    mode === 'side'
      ? ({ session: 'inherit' } as const)
      : ({
          session: 'start',
          historyKey: CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY,
          type: 'push',
        } as const);

  return (
    <EuiPortal>
      <EuiFlyout
        onClose={onClose}
        aria-labelledby={titleId}
        data-test-subj="investigationOwnerEvidenceFlyout"
        flyoutMenuProps={{ title: TITLE }}
        size="m"
        outsideClickCloses={false}
        {...sessionProps}
      >
        <EuiFlyoutHeader hasBorder>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.eyebrow', {
              defaultMessage: 'Suggested owner',
            })}
          </EuiText>
          <EuiTitle size="s">
            <h2 id={titleId}>
              <TeamLink
                team={suggestion.team}
                name={suggestion.name}
                testSubject="investigationOwnerEvidenceTeam"
              />{' '}
              {i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.headingRest', {
                defaultMessage: 'may own {service}',
                values: { service },
              })}
            </h2>
          </EuiTitle>
          <EuiSpacer size="s" />
          <EuiBadge color="hollow">
            {i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.unconfirmed', {
              defaultMessage: 'Unconfirmed',
            })}
          </EuiBadge>
        </EuiFlyoutHeader>
        <EuiFlyoutBody>
          <EuiText size="xs" color="subdued">
            <strong>
              {i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.why', {
                defaultMessage: 'Why we suggest this',
              })}
            </strong>
          </EuiText>
          <EuiSpacer size="xs" />
          <div css={boxCss} data-test-subj="investigationOwnerEvidenceWhy">
            <EuiText size="s">
              {summary ? <p>{summary}</p> : null}
              {quote && quote !== summary ? <blockquote>{quote}</blockquote> : null}
              {!hasDetail ? (
                <p>
                  {i18n.translate('xpack.agenticInvestigations.ownership.evidence.noDetail', {
                    defaultMessage: '{source} reported this. It sent no further detail.',
                    values: { source: system ?? 'A source' },
                  })}
                </p>
              ) : null}
            </EuiText>
          </div>

          <EuiSpacer size="m" />
          <EuiText size="xs" color="subdued">
            <strong>
              {i18n.translate('xpack.agenticInvestigations.ownership.evidenceFlyout.where', {
                defaultMessage: 'Where it was found',
              })}
            </strong>
          </EuiText>
          <EuiSpacer size="xs" />
          <EuiText size="s" data-test-subj="investigationOwnerEvidenceSource">
            {system
              ? i18n.translate('xpack.agenticInvestigations.ownership.evidence.from', {
                  defaultMessage: 'From {system}',
                  values: { system },
                })
              : i18n.translate('xpack.agenticInvestigations.ownership.evidence.fromRecords', {
                  defaultMessage: 'Source not recorded',
                })}
          </EuiText>
          {url ? (
            <>
              <EuiSpacer size="xs" />
              <EuiLink
                href={url}
                target="_blank"
                external
                data-test-subj="investigationOwnerEvidenceLink"
              >
                {i18n.translate('xpack.agenticInvestigations.ownership.evidence.open', {
                  defaultMessage: 'Open in {system}',
                  values: { system: system ?? 'source' },
                })}
              </EuiLink>
            </>
          ) : null}

          {others.length > 0 ? (
            <>
              <EuiSpacer size="m" />
              <EuiHorizontalRule margin="none" />
              <EuiSpacer size="m" />
              <EuiText size="xs" color="subdued">
                <strong>
                  {i18n.translate(
                    'xpack.agenticInvestigations.ownership.evidenceFlyout.otherOwners',
                    {
                      defaultMessage: 'Other possible owners ({count})',
                      values: { count: others.length },
                    }
                  )}
                </strong>
              </EuiText>
              <EuiListGroup flush size="s" maxWidth={false}>
                {others.map((item) => (
                  <EuiListGroupItem
                    key={item.team}
                    label={item.name}
                    onClick={() => setTeam(item.team)}
                    data-test-subj={`investigationOwnerEvidenceOther-${item.team}`}
                    extraAction={
                      getTeamProvider()?.openObject
                        ? {
                            iconType: 'external',
                            alwaysShow: true,
                            'aria-label': OPEN_TEAM(item.name),
                            onClick: () =>
                              getTeamProvider()!.openObject!({ kind: 'team', id: item.team }),
                            'data-test-subj': `investigationOwnerEvidenceOpenTeam-${item.team}`,
                          }
                        : undefined
                    }
                  />
                ))}
              </EuiListGroup>
            </>
          ) : null}
        </EuiFlyoutBody>
        {canDecide ? (
          <EuiFlyoutFooter>
            <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  flush="left"
                  color="danger"
                  isDisabled={isBusy}
                  onClick={() => {
                    onReject(suggestion.team);
                    onClose();
                  }}
                  data-test-subj="investigationOwnerEvidenceReject"
                >
                  {rejectLabel}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButton
                  fill
                  isDisabled={isBusy}
                  onClick={() => {
                    onAccept(suggestion.team);
                    onClose();
                  }}
                  data-test-subj="investigationOwnerEvidenceAccept"
                >
                  {acceptLabel}
                </EuiButton>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlyoutFooter>
        ) : null}
      </EuiFlyout>
    </EuiPortal>
  );
};
