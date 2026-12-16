/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  spaceTest,
  tags,
  CUSTOM_QUERY_RULE,
  CURRENT_USER_PROFILE_API_PATH,
  AlertWorkflowStatus,
  ALERT_CLOSE_MENU_ITEM_TEST_SUBJ,
  ClosingReasonOption,
  closedAlertsToastText,
  ELASTIC_INTERNAL_ORIGIN_HEADER,
  type ScoutPage,
} from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';

const RECORDED_REQUESTS = ['/users/_find', '/signals/assignees', '/user_profile'];
const RECORDED_TEST_SUBJECTS = {
  add: 'securitySolutionFlyoutHeaderAssigneesAddButton',
  apply: 'securitySolutionAssigneesApplyButton',
  panel: 'securitySolutionAssigneesApplyPanel',
};

// Temporary, for https://github.com/elastic/kibana/issues/306073: records where the assignees
// popover and its anchor are over time, plus the requests, clicks and scrolls around them.
const recordAssigneesPopover = (page: ScoutPage) => {
  const startedAt = Date.now();
  const steps: string[] = [];
  const mark = (step: string) => steps.push(`+${Date.now() - startedAt}ms ${step}`);

  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (RECORDED_REQUESTS.some((recorded) => path.includes(recorded))) {
      mark(`request ${request.method()} ${path}`);
    }
  });
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (RECORDED_REQUESTS.some((recorded) => path.includes(recorded))) {
      mark(`response ${response.status()} ${path}`);
    }
  });

  const watchPage = () =>
    page.evaluate(
      ({ subjects, since }) => {
        const timeline: string[] = [];
        const push = (entry: string) => {
          if (timeline.length < 300) {
            timeline.push(`+${Date.now() - since}ms ${entry}`);
          }
        };
        const find = (subject: string) => document.querySelector(`[data-test-subj="${subject}"]`);
        const box = (element: Element | null | undefined) => {
          if (!element) {
            return 'none';
          }
          const { left, top, width, height } = element.getBoundingClientRect();
          return [left, top, width, height].map(Math.round).join(',');
        };
        const nameOf = (target: EventTarget | null) => {
          if (!(target instanceof Element)) {
            return 'document';
          }
          return (
            target.closest('[data-test-subj]')?.getAttribute('data-test-subj') ??
            target.tagName.toLowerCase()
          );
        };
        const state = () => {
          const add = find(subjects.add);
          const wrapper = add?.parentElement;
          const anchor = wrapper?.parentElement;
          const content = find(subjects.panel);
          const dialog = content?.closest('[role="dialog"]');
          const placement =
            dialog instanceof HTMLElement
              ? `${getComputedStyle(dialog).position} top:${dialog.style.top} left:${
                  dialog.style.left
                } ${dialog.className.split(' ').pop()}`
              : '';
          return [
            `add ${box(add)}`,
            `${wrapper?.tagName} ${box(wrapper)}`,
            `${anchor?.tagName} ${box(anchor)}`,
            `${anchor?.parentElement?.tagName} ${box(anchor?.parentElement)}`,
            `popover ${box(dialog)} ${placement}`,
            `options ${content?.querySelectorAll('[role="option"]').length ?? 0}`,
            `apply ${box(find(subjects.apply))}`,
            `scroll ${Math.round(window.scrollY)}`,
            `focus ${nameOf(document.activeElement)}`,
          ].join('; ');
        };

        let lastState = '';
        const sample = () => {
          const currentState = state();
          if (currentState !== lastState) {
            lastState = currentState;
            push(currentState);
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);

        for (const type of ['pointerdown', 'mouseup', 'click']) {
          document.addEventListener(
            type,
            (event) => {
              const point =
                event instanceof MouseEvent
                  ? `${Math.round(event.clientX)},${Math.round(event.clientY)}`
                  : '';
              push(`${type} on ${nameOf(event.target)} at ${point}`);
            },
            true
          );
        }
        document.addEventListener(
          'scroll',
          (event) => {
            const { target } = event;
            const top = target instanceof Element ? Math.round(target.scrollTop) : window.scrollY;
            push(`scroll of ${nameOf(target)} to ${top}`);
          },
          true
        );

        Object.assign(window, { assigneesPopoverTimeline: timeline });
      },
      { subjects: RECORDED_TEST_SUBJECTS, since: startedAt }
    );

  const report = async () => {
    const timeline = await page
      .evaluate(
        () =>
          (window as Window & { assigneesPopoverTimeline?: string[] }).assigneesPopoverTimeline ??
          []
      )
      .catch(() => ['page is gone']);
    return ['[assignees popover]', 'steps:', ...steps, 'page:', ...timeline].join('\n');
  };

  return { mark, watchPage, report };
};

spaceTest.describe(
  'Document flyout v2 — alerts page entry',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    let ruleName: string;

    spaceTest.beforeEach(async ({ browserAuth, apiServices, scoutSpace }) => {
      ruleName = `${CUSTOM_QUERY_RULE.name}_${scoutSpace.id}_${Date.now()}`;
      await apiServices.detectionRule.createCustomQueryRule({
        ...CUSTOM_QUERY_RULE,
        name: ruleName,
        index: ['auditbeat-*'],
      });
      await browserAuth.loginAsPlatformEngineer();
    });

    spaceTest.afterEach(async ({ apiServices }) => {
      await apiServices.detectionRule.deleteAll();
      await apiServices.detectionAlerts.deleteAll();
    });

    spaceTest(
      'header status badge: closing with a reason updates the badge to closed',
      async ({ pageObjects }) => {
        await pageObjects.documentFlyout.openForRule(ruleName);

        // Navigate to the closing reason sub-panel
        await pageObjects.documentFlyout.openStatusPopover();
        await pageObjects.documentFlyout.clickStatusPopoverAction(ALERT_CLOSE_MENU_ITEM_TEST_SUBJ);

        // Closing reason selectable must appear and the submit button must be disabled until a reason is chosen
        await expect(pageObjects.documentFlyout.closingReasonSelectable).toBeVisible();
        await expect(pageObjects.documentFlyout.closingReasonSubmitButton).toBeDisabled();

        // Select "False Positive" and confirm the button becomes enabled
        await pageObjects.documentFlyout.selectClosingReason(
          ClosingReasonOption.FALSE_POSITIVE.label
        );
        await expect(pageObjects.documentFlyout.closingReasonSubmitButton).toBeEnabled();

        await pageObjects.documentFlyout.submitClosingReason();

        // Assert only the user-visible reactions: a success toast and the status badge flipping to
        // CLOSED. The request payload (status/reason wire format, including the invalid-reason 400
        // case) is covered server-side in open_close_signals_route.test.ts, so we don't re-assert
        // it from the UI.
        await pageObjects.toasts.waitFor();
        expect(await pageObjects.toasts.getHeaderText()).toContain(closedAlertsToastText(1));
        await expect(pageObjects.documentFlyout.statusBadge).toContainText(
          AlertWorkflowStatus.CLOSED,
          { timeout: 15_000 }
        );
      }
    );

    spaceTest(
      'assignees: assigning the current user shows the avatar in the flyout header',
      async ({ browserAuth, pageObjects, page, kbnUrl, log }) => {
        // A shared test server keeps the profile of every user that logged in. Log in as a few
        // more users first, so the assignees list is too long for the popover to open downward.
        await browserAuth.loginAsAdmin();
        await browserAuth.loginAsPrivilegedUser();
        await browserAuth.loginAsViewer();
        await browserAuth.loginAsPlatformEngineer();

        const recorder = recordAssigneesPopover(page);

        try {
          await pageObjects.documentFlyout.openForRule(ruleName);

          // Resolve the logged-in user's username to build the right selectable option selector.
          // The 'x-elastic-internal-origin' header is required in serverless where
          // server.restrictInternalApis=true blocks internal routes without it.
          const meResponse = await page.request.get(kbnUrl.get(CURRENT_USER_PROFILE_API_PATH), {
            headers: ELASTIC_INTERNAL_ORIGIN_HEADER,
          });
          const { username } = await meResponse.json();

          await recorder.watchPage();
          recorder.mark('open the panel');
          await pageObjects.documentFlyout.openAssigneesPanel();

          // Select the current user — Apply must become enabled
          recorder.mark('select the user');
          await pageObjects.documentFlyout.selectAssignee(username);
          await expect(pageObjects.documentFlyout.assigneesApplyButton).toBeEnabled();

          recorder.mark('click Apply');
          await pageObjects.documentFlyout.applyAssignees();
          recorder.mark('Apply clicked');

          // The user-visible reaction: the assigned user's avatar appears in the flyout header. The
          // assignees request payload (add/remove ids) is covered server-side in
          // set_alert_assignees_route.test.ts, so we don't re-assert it from the UI.
          await expect(pageObjects.documentFlyout.getAssigneeAvatar(username)).toBeVisible({
            timeout: 10_000,
          });
        } finally {
          log.info(await recorder.report());
        }
      }
    );
  }
);
