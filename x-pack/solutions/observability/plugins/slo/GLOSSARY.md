# SLO

Service Level Objectives: definitions, the rollup data computed from their source data, and the settings that govern how that data is stored and kept.

## Language

### Settings

**Global SLO settings**:
Settings that apply to the whole deployment, across all spaces, and that only an SLO global admin can read or change. Changing them also requires the `delete_index` privilege on SLI indices, because SLI retention deletes SLI data in all spaces.
_Avoid_: Cluster settings, admin settings

**Space SLO settings**:
Settings that apply to a single space and that any user with SLO write access in that space can change.
_Avoid_: SLO settings (ambiguous), global settings

**SLO global admin**:
A user granted the SLO feature's `All` privilege on all spaces.
_Avoid_: Admin, superuser, operator

**Config override**:
A global SLO setting fixed by the operator in `kibana.yml`; while it is set, it takes precedence over the stored value, which an SLO global admin can still change for when the override is removed.
_Avoid_: YML setting, locked setting, overwrite

**Effective setting**:
The value a global SLO setting actually has: the config override when set, otherwise the stored value, otherwise the default.
_Avoid_: Resolved setting, current setting

### SLI storage

**Dated SLI index**:
An SLI index holding the rollup data of one period, named after the period's start date.
_Avoid_: Rollover index, daily index

**Rounding**:
The period covered by one dated SLI index: monthly, weekly or daily.
_Avoid_: Rollover, index period, granularity

**Requested rounding**:
The rounding an SLO global admin saved in the global SLO settings: monthly, weekly or daily. None is saved by default; once saved, it can be changed but not removed.
_Avoid_: Configured rounding, rounding setting

**Default rounding**:
The rounding the resource installer measures from the SLI data volume when the rounding schedule is created, stored as `internal.defaultRounding`; it is used while no rounding is requested. It is chosen once and never measured again.
_Avoid_: Automatic rounding, computed rounding

**Legacy rounding**:
The rounding a resources version used before the rounding schedule existed (monthly before 3.6, daily for 3.6, monthly after); it applies to that version's data before the first scheduled segment.
_Avoid_: Historical rounding

**Rounding segment**:
A rounding together with the instant from which it applies; a segment in effect never changes.
_Avoid_: Rounding change, rounding entry

**Rounding schedule**:
The ordered list of rounding segments, past and pending, shared by every resources version, that decides which dated SLI index a rollup document goes to. The resource installer is its only writer.
_Avoid_: Routing state, rounding history, changes over time

**Cutover**:
The start of the first scheduled segment after the legacy rounding: the first UTC month start at least 7 days after the rounding schedule is created.
_Avoid_: Switch date, migration date

**Routing pipeline**:
The shared ingest pipeline, scoped to the major resources version, that every per-SLO SLI pipeline calls to route its documents to a dated SLI index; it is rendered from the rounding schedule.
_Avoid_: Shared pipeline, date index pipeline

**SLI retention**:
The policy that deletes dated SLI indices, and the data in them, once their whole period is older than the retention period. Disabled unless an SLO global admin or a config override enables it.
_Avoid_: Retention policy (ambiguous with ILM), data cleanup

**Retention period**:
The number of days of SLI data kept when SLI retention is enabled.
_Avoid_: Policy, retention days, TTL

**Aged-out index**:
A dated SLI index whose whole period ends before the retention period.
_Avoid_: Old index, expired index

**Empty dated SLI index**:
A dated SLI index holding no document, old enough that no backfill writes to it any more; deleting it loses no data.
_Avoid_: Empty rollover index, orphan index
