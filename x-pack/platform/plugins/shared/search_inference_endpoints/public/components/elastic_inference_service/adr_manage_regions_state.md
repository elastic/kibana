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

- `useState` holds the location type and the toggle.
- `useSetSelection` keeps the initial and current selection for each type. `useRegionTabState` also groups regions by geography for display.
- A policy allows geographies or regions, never both. When the user switches type, `handleLocationTypeChange` restores both selections to their initial values. UI code must use this handler, because `setActiveTab` alone skips the reset.
- The modal reads shared controls from `common`, and uses `geoTab` or `regionTab` for the active list.

Values computed on every render:

| Value            | Meaning                                                            |
| ---------------- | ------------------------------------------------------------------ |
| `isDirty`        | The user has changed something.                                    |
| `pendingDelete`  | Turning off an existing policy, so there is a deletion to confirm. |
| `isSaveDisabled` | Save is blocked. See below.                                        |

Save is disabled when:

- the modal is loading, saving or deleting, or
- **Use custom region policy** is off and there is no saved policy, so there is nothing to save or remove. This is how the modal opens when no policy exists, or
- **Use custom region policy** is on and the selection is empty, or
- **Use custom region policy** is on, a saved policy exists, and the active selection has not changed.

### 3. Saving or removing the policy

Clicking Save opens a confirmation. It does not write anything.

The hook tracks which dialog is open, whether the user dismissed the callout, and any `conflictArtifacts` from a failed save. Click handlers and mutation callbacks update this state. Each confirmation dialog manages its own checkbox.

- **Custom policy:** `handleConfirmSave` sends a `PUT` with `allowed_geos` or `allowed_regions`. The tab and toggle are not in the request body.
  - If the change would affect indices or pipelines, the dialog lists them.
  - To retry, the user checks the option to ignore endpoint errors. That adds `force=true` to the request.
- **Remove existing policy:** the user acknowledges the reset, then confirms the `DELETE`.

After the request:

- **Failure:** the confirmation stays open.
- **Save succeeds:** `useSaveRegionPolicy` replaces the cached policy with the one Kibana returns.
- **Delete succeeds:** `useDeleteRegionPolicy` sets the cached policy to `null`.
- **After a save or delete succeeds:**
  - The modal closes.
  - The new policy can change which endpoints are available, so the hook calls `invalidateQueries` on `INFERENCE_ENDPOINTS_QUERY_KEY`. React Query then fetches the endpoint list again, and the page shows the updated list.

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
