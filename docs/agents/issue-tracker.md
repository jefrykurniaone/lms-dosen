# Issue tracker

The tracker is local markdown under `.scratch/`, one folder per run at `.scratch/<run-slug>/`. It has no CLI, and Git ignores it, so it exists only on the owner's machine. A session that plans or orchestrates a run here uses this tracker as recorded and does not detect it again.

## Structure

- A run holds `map.md` (live state), `map-log.md` (history), `spec-NN-<slug>.md` and `issues/NN-<slug>.md`.
- A child names its parent in a `Part of:` header line.
- A blocking edge is a `Blocked by: NN, NN` header line on the blocked ticket. The ticket is free when every ticket it lists carries `Status: resolved`.

## Labels

Header lines stand in for labels.

| Label                | Header line               | Meaning                                         |
| -------------------- | ------------------------- | ----------------------------------------------- |
| `meta:orchestration` | the file name `map.md`    | The execution map of a run                      |
| `ready-for-agent`    | `Status: ready-for-agent` | An executor can take it once it is unblocked    |
| `ready-for-human`    | `Status: ready-for-human` | Only the owner can do it, or it was handed over |
| `needs-info`         | `Status: needs-info`      | It waits for an answer                          |
| `wontfix`            | `Status: wontfix`         | It will not be done                             |
| closed               | `Status: resolved`        | Done and recorded                               |
| `run:<slug>`         | `Run: <slug>`             | The run it belongs to                           |
| `spec:<slug>`        | `Spec: <slug>`            | The spec it delivers                            |
| `executor:<tier>`    | `Executor: <tier>`        | `fable`, `opus` or `sonnet`                     |
| `effort:<level>`     | `Effort: <level>`         | `medium`, `high` or `xhigh`                     |

## Operations

The mechanics are in `TRACKERS.md` of the `grill-to-waves` skill, section _Local markdown (`.scratch/`)_.

| Operation              | Where                      |
| ---------------------- | -------------------------- |
| Publish an item        | **Publish**                |
| Link as child          | **Link as child**          |
| Record a blocking edge | **Blocking edge**          |
| Label                  | **Label**                  |
| Read the frontier      | The section as a whole     |
| Comment                | **Comment**                |
| Deliver the run        | **Deliver** under _GitHub_ |
