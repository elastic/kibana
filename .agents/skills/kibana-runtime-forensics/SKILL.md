---
name: kibana-runtime-forensics
description: Diagnose a Kibana UI bug on a live dev instance by driving Chrome through chrome-devtools-mcp. Use when asked why a page is janky, re-rendering, leaking memory, or visually wrong, and the cause is unknown. Read-only; the deliverable is a cited diagnosis, not a fix.
disable-model-invocation: true
---

# Kibana runtime forensics

Instrument the running app rather than reasoning from source. The deliverable is a **cited diagnosis**: the signal captured, the finding it reduces to, the experiment that proved the mechanism, and the source location. No fix unless asked.

## Not this skill

- Proving a known change works: `kibana-ui-verification`.
- Page load cost or a bundle limit regression: `optimize-bundle-size`, which has the baseline procedure.
- A failing CI test: `flaky-test-investigator`.
- A cause you already know: stop and fix it.

## Before driving

Run `../kibana-ui-verification/references/live_instance.md`, then follow `../kibana-ui-verification/references/driving.md`.

Two of those checks decide whether a symptom is even real. A bundle owned by a second optimizer produces `Cannot read properties of undefined (reading 'call')` during plugin bootstrap, which is an environment fault and not a bug in the code under investigation. And anything already in the console before you act is baseline, not a finding.

## Playbooks

Pick by symptom. Each ends in a finding mapped to source.

### Re-render loop or a view that never settles

Kibana apps compose observables, saved search state and refresh intervals, so the usual cause is a subscription that re-fires rather than a React loop on its own.

1. Trace the idle page for about five seconds. Activity without input is the signal.
2. `list_network_requests` before and after. Repeated identical search requests point at the data fetch being re-triggered.
3. Prove it on the live page instead of by reading source: wrap the suspect with `evaluate_script` and show the count climbing while nothing is touched. A `fetch` counter, a store dispatch counter or a `MutationObserver` count all work.
4. Check whether the refresh interval in the URL's `_g` parameter explains it before blaming code.

### Memory growth

Open and close the suspect surface, a flyout, a panel or an app switch, enough times for a trend to show, taking a heap snapshot at each end. Kibana leaks usually retain through a subscription that outlives its component, so trace the retainer chain to its root and report that chain. Detached DOM nodes held by an unclosed observable are the common shape.

### Visual or layout bug

1. Capture the failing state, and use `screencast_start` and `screencast_stop` if it only appears in transit.
2. `get_css_styles` on the element. For clipping, sticky and stacking bugs, walk ancestors and name the first one that creates a containing block or clips.
3. Check both themes with the developer toolbar's theme toggle, and more than one viewport with `resize_page`. EUI ships both themes, so a bug in one is still a bug.
4. Rule out a failed request or a console error behind the symptom before blaming layout.

## Report

1. **Signal.** What was captured, on which page and state, with artifact paths.
2. **Finding.** The repeating call, retainer chain or offending style, reduced as far as it goes.
3. **Mechanism.** The experiment that confirmed it rather than suggested it.
4. **Source.** File and symbol, found by searching the repo, never guessed from a name.
5. **Baseline and gaps.** Pre-existing noise, and whatever could not be verified.

A check that could not run is **inconclusive**. A confident claim with no artifact is not a finding.
