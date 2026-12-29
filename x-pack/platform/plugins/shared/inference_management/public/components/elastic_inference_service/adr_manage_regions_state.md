# ADR: State management in `useManageRegionsState`

**Status:** Accepted
**Date:** 2026-12-08
**Deciders:** @elastic/search-ml-ux

## Summary

- Elasticsearch stores the region policy.
- When the modal opens, Kibana reads the policy and uses it to set the starting checkboxes.
- The user's unsaved choices live only in the modal, in local React state.
- Nothing is written to Elasticsearch until the user confirms a save or reset.

## Context

Two queries feed the modal. Both are held by React Query in browser memory.

| Query         | Hook                                                  | What it provides                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Region policy | [`useRegionPolicy`](../../hooks/use_region_policy.ts) | The saved policy. Kibana [reads it from Elasticsearch](../../../server/lib/region_policy.ts) with `GET /_inference/_region_policy`. Cached under `REGION_POLICY_QUERY_KEY`.                                                                                                                                                                                                                                                                                                                               |
| Endpoint list | [`useEisModels`](../../hooks/use_eis_models.ts)       | The locations the user can pick from. `useEisModels` calls [`useQueryInferenceEndpoints`](../../hooks/use_inference_endpoints.ts), and Kibana [reads all inference endpoints from Elasticsearch](../../../server/lib/fetch_inference_endpoints.ts) with `GET /_inference/_all`. Cached under `INFERENCE_ENDPOINTS_QUERY_KEY`. `useEisModels` keeps only the Elastic Inference Service endpoints that are not hidden and don't need a template, and the hook builds the regions and geographies from them. |

Things to know:

- The page header and the modal both call `useRegionPolicy`, so they share one cached result. The header may have cached "no policy" before someone saved one.
- A refresh of the endpoint list can change the available locations. It must not replace what the user has selected.
- Closing `ManageRegionsModal` discards the user's selections. It does not change the saved policy.

## Decision

### 1. Setting the starting values

The hook sets the starting values once, after both queries finish loading.

- **Fresh policy required.** Even if a policy is cached, `useRegionPolicy` must finish a fetch after the modal mounts (`isFetchedAfterMount`).
- **Starting values.** A `useEffect` passes the saved policy and the available locations to [`computeSeedState`](../../utils/compute_seed_state.ts), which picks what the modal shows first.

  Find the row that matches the saved policy. The other columns show how the modal looks when it opens.

  | If the saved policy…       | Location type selected | **Use custom region policy** toggle | Locations checked     |
  | -------------------------- | ---------------------- | ----------------------------------- | --------------------- |
  | lists geographies          | Geographies            | On                                  | The saved geographies |
  | lists regions              | Regions                | On                                  | The saved regions     |
  | does not exist or is empty | Geographies            | Off                                 | None                  |

  A saved location that is no longer in the endpoint list is left unchecked.

- **Errors.**
  - A 404 means no policy (`null`). Other failures show an error.
  - If a fetch fails, the hook uses whatever data React Query still has. A cached policy can still supply the starting choices. Without policy data, it uses the no-policy defaults.
  - Without endpoint data, no locations are available to check.
- **Guards.** `isNewPolicy` records that the hook started without policy entries. `syncedFromInitial` stops later query updates from resetting the form.

### 2. Tracking the user's changes

- **Each selection keeps its starting value.** This lets the hook tell whether the user changed anything, and undo a change without fetching the policy again.
- **Switching location type resets both selections.** A policy allows geographies or regions, never both, so choices from the other type must not be carried over.
- **Flags such as "has changes" and "Save disabled" are computed on every render, not stored.** A stored copy could fall out of step with the selection.

The exact rules are in [`use_manage_regions_state.ts`](./use_manage_regions_state.ts). The tests under "toggle-driven dirty tracking" and "handleLocationTypeChange" in [`use_manage_regions_state.test.ts`](./use_manage_regions_state.test.ts) cover them.

### 3. Saving or removing the policy

- **Nothing is written until the user confirms.** Changing the region policy can affect indices and pipelines, so Save and Remove both open a confirmation first.
- **The modal stays open if the request fails.** The user can read the error, or retry and ignore endpoint errors, without losing their choices.
- **After a save or delete succeeds, the hook updates the cache directly and closes the modal.** It puts the saved policy (or `null` after a delete) into the React Query cache, so the page header updates without another request. It also refetches the endpoint list, because the new policy can change which endpoints are available.

The tests under "confirmation flow", "handleConfirmSave" and "handleConfirmDelete" cover the details.

## Alternatives considered

| Option                            | Why we didn't use it                                                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Redux or a Kibana state container | Only this modal uses the edits, so a shared store adds setup for no gain.                                                                                                                        |
| React context                     | Context saves you from passing props through many components. We don't have that problem: `ManageRegionsModal` gives each child its values as props directly. Context would only add extra code. |

## Consequences

- **Tests for the starting values.** [`use_manage_regions_state.test.ts`](./use_manage_regions_state.test.ts) checks that the hook sets the starting values only once, and only after it has fresh data:
  - "does not seed while either query is still loading"
  - "does not seed from cached empty policy until the query has fetched after mount"
  - "does not seed twice if already synced"
- **The downside.** One hook handles loading the data, tracking the user's changes and saving them, so it is fairly large.
- **When to change this design.** Move the state out of the hook into a shared store if either of these becomes true:
  - another component, outside the modal, needs the user's unsaved choices
  - the choices must be kept after the modal closes
- **If the hook gets harder to follow** because many values must be updated together, switch to `useReducer` first. It is a smaller change than a shared store.
