# Test my team · M-D local pilot

Use the existing pokeMCP planner to pick four, then play two candidate leads against the same seeded opponents in Champions Lab. The companion runs over stdio under one local OS account. It has no public endpoint, account service, telemetry upload or background scheduler.

For a standalone two-turn example, run `bun run coach:walkthrough` after setup and open `coaching/.cache/walkthrough.html`. For the [hosted coaching prototype](HOSTED.md), run `bun run coach:hosted-demo --practice`. It includes a matchup report, team edits and replayable drills. Play a few turns, run `debrief`, then `retry` and `back`. The [evaluation report](EVALUATION.md) covers the replay-trained models, paired tests and offline player study. The stdio pilot below runs independently.

## Try it

With a prepared checkout, run `bun run coach:demo` at the repository root. It selects an example team, tests several tournament opponents and opens the weakest held-out matchup at team preview. It saves nothing.

For a local MCP host use the repo root as working directory, command `node` and arguments `--import`, `tsx`, `coaching/server.ts`. For hosts without a working-directory option launch from a wrapper that changes to this checkout first. The public server remains separate.

Example prompt for a host with the companion enabled

> Take my six-set Showdown paste, run field_start and check field_result. Explain the weakest held-out matchup, both lead options and the assumptions. Open practice against that opponent and wait for my decision at preview. Ask before saving.

- Use `coach_sheets` and `coach_sheet` to get example pastes. Use six level-50 sets with abilities, natures, moves and Champions stat points on EVs lines. The pilot accepts Showdown paste text. It does not retrieve links.
- Use `coach_start` with a test containing paste, either opponent paste or sheet ID, and optionally seed and rounds (1–8). Poll `coach_status` and read `coach_result`. Cancel an individual job with `coach_cancel`. One subprocess runs at a time with a 60-second execution deadline, 384 MiB V8 old-space limit and eight outstanding jobs at most. Jobs expire after 15 minutes. Set COACH_PAUSED=1 before starting to block new submissions.
- `field_start` samples one qualifying roster per event from up to six events, excluding repeated rosters and your own six. It needs four distinct events. `field_result` selects between the planner lead and its back pair using older events, then evaluates that choice on the two newest held-out events. Inspect individual reports with the returned job IDs. This small diagnostic cannot establish a population win rate.
- `version_save` persists a completed job only on request. Use `version_rerun` with an optional edited paste, then save with the original ID as parent. `version_compare` always shows changed slots and compares outcomes only with aligned seeds, settings, opponent and provenance. `version_export` returns a JSON bundle, including the original inputs. `version_import` validates and recomputes from its input, ignoring old scores. A sheet ID must still exist in the local snapshot. `version_list` shows pool changes after restart. `version_delete` needs confirmation and removes one stored version and its report. Other versions, exported files and transient jobs remain separate.
- `practice_open` starts a fresh game or best of three against the balanced bot using a report's teams. It does not recreate an opposing pilot's hidden actions. Use `practice_choose` with the decision number, `practice_observe` to reconnect, and `practice_retry` to branch before a past choice. To resume after restart, keep the output of `practice_checkpoint` and the matching saved version ID. `practice_resume` checks both inputs and the replayed page. Use `practice_review` after the set to revisit the first faint in each game. That turn is a review suggestion, not a causal diagnosis. `practice_close` returns player-side logs. Sessions expire after 30 idle minutes.

The SQLite file defaults to ~/.pokemcp-coaching/versions.sqlite. Set COACH_HOME to a separate mode-0700 directory for a distinct local profile. Storage is plaintext. Anyone with access to that OS account or its MCP tools can retrieve versions. The host can see returned data. Never put this stdio service behind a shared HTTP endpoint.

## Rebuild

Use Node 22.18+ or a newer supported Node release, Bun, npm, Git and authenticated Wrangler with read access to the project's KV and D1. The scripts expect an adjacent Champions Lab clone with its Showdown Git checkout. Override CHAMPIONS_LAB to point to a different clone. The two commits pinned in setup.sh must exist locally.

```sh
bun install --frozen-lockfile
bash coaching/setup.sh
bash coaching/snapshot.sh
bun run coach:test
bun run coach:demo
bun run coach:benchmark
```

Setup archives immutable revisions into the ignored cache, builds upstream Showdown without the Lab's M-C performance patch and switches both format IDs in the isolated adapter. It leaves the adjacent project untouched. The snapshot script reads the M-D eligibility list and public top-eight sheets without trainer names. Restart the server after refreshing. Keep old snapshots if exact replay matters.

## Evidence and limits

On December 13, 2026 the data source labeled all five qualifying events M-C. Each also explicitly named Reg M-D and contained a species newly eligible under M-D. Both conditions and the date window are required to admit an M-C-labeled event. The source database remains unchanged. The original audit used 32 of 40 sheets. Practice now accepts 39 after [targeted eligibility checks](EVALUATION.md#practice-eligibility). Excluded sheets and reasons are visible in `coach_sheets`. The remaining sheet requires planner support for Storm Drain.

Sheets omit stat points. The pilot estimates 32 Speed, 32 in the higher base attacking stat (Special Attack on ties) and 2 HP. The planner and battle engine can differ on new abilities and item effects. Each report plays both seats for each seed against a sampled bring. The default two seeds use balanced and pressure pilots, so style and seed are confounded. Treat reversals as prompts for more trials.

A local sequential benchmark completed 100 of 100 eight-game reports with p95 wall time 811 ms and about 112 CPU seconds total. This includes child startup. The reference pool digest was 5b3ee6e3fe7f6e799d2ff23ea59fd36d4eff318b00847f14606888af9de213b1. Shared load, hosting costs, cross-device account isolation, external host behavior and predictive accuracy remain untested. See the [release gates](../docs/COACHING_PLAN.md).
