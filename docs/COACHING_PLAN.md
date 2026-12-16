# Test my team

[Run the local coaching pilot](../coaching/README.md). P2–P4 have local implementations. Public release still requires rules reconciliation, hosted load and cost checks, private account isolation and human review.

The [multi-turn practice guide](../coaching/HOSTED.md#try-a-decision) covers replay, debrief and player-proposed alternatives. The [evaluation report](../coaching/EVALUATION.md) separates forecasting accuracy, simulated interventions and the pending player study. The next product decision depends on whether players improve on unfamiliar boards without assistance.

Implementation plan for P2–P4, December 13, 2026. Estimates assume one engineer and start after the preceding release gate. The goals below are proposed pilot targets.

A player pastes six sets, learns which opposing leads cause trouble, changes one set and sees whether that change helps against the same opponents. Start with a single matchup. Preserve the existing instant tools and complete text responses throughout.

## P2 — A matchup report a player can check (3 weeks)

1. **Prove rules compatibility first.** Use the adjacent Champions Lab package as the simulation owner. Its README still targets M-C. Pin the engine revision, rules, legality snapshot and tournament pool independently. Build a shared fixture pack covering M-D additions, Mega forms, item clauses, stat points, speed ties and spread damage. Compare both validators and hand-checked damage cases. Quarantine mislabeled tournament sheets. Block M-D simulation on any unexplained disagreement or missing M-D pool. The historical fallback for usage display must never silently choose simulation rules.
2. **Deliver one vertical slice.** From plan_matchup, let the player explicitly test two legal teams. Keep the existing heuristic available immediately. Queue a bounded job on an isolated Node runner around simulate_matchup and grade_leads. Implement start, status, result and cancel with idempotency, owner-scoped access, deadlines, caps on CPU and queue depth, and short-lived results. Test duplicate submission, disconnect, expired access, cancellation and worker failure. Disable new jobs independently of lookup and calculation tools.
3. **Return a decision.** Show two lead options and their four-member selections, what each loses to, one checkable damage or speed benchmark and a replayable example. Include wins, losses, ties, sample size, pilot behavior, imputed sets, seeds and snapshot dates. Label estimates as bot outcomes. Keep human win probabilities out of the report.
4. **Expand to the opponent pool.** Wrap playbook_start and playbook_result only after the single-matchup pilot passes. Select candidates on one set of opponents and confirm on held-out events. Pair sides and seeds, report uncertainty across opponents and show when pilot choice reverses the ranking. Review representative failures with experienced players before broadening recommendations.

**Pilot gate** — Replay identical inputs deterministically, prevent cross-user reads and measure completion, p95 wait, cost per report and impact on existing tools. Target 95 of 100 bounded jobs completed within 60 seconds and under 10% change in ordinary tool p95 at matched load. Establish a spending ceiling from the first benchmark before opening public jobs.

## P3 — Save and compare versions (2–3 weeks)

1. Start with a downloadable team and report bundle. Add opt-in private storage after reviewing account ownership, retention, export and deletion. Keep the public connector usable without an account. Never repurpose public share links as private storage.
2. Save immutable versions with a parent, regulation and change note. Show an exact diff across moves, items, abilities, natures and points. Revalidate on import and after a regulation change.
3. Use Champions Lab compare_runs for paired comparisons. Require matching engines, pilots, rules, seeds and opponents. Offer a matched rerun for incompatible reports. Show which matchups improved or regressed and mark inconclusive differences.

**Pilot gate** — A player can resume on another device, compare a one-change edit, restore the original and delete both versions and derived reports. Test access isolation, interrupted saves, stale snapshots and deletion. Track completed comparisons and opt-in seven-day return usage.

## P4 — Practice the hard matchups (3+ weeks)

1. Start a single practice game from a weak matchup with match_open, match_observe, match_choose and match_close. Show only the player's information. Preserve turn numbers across reconnects and reject duplicate or stale actions.
2. After the game, let the player revisit a decision and try a second line. Use triage_losses to identify a concrete choice to practice. Label counterfactuals and keep hidden opponent information out of live advice.
3. Add best-of-three practice and an opt-in refresh when new ladder data or tournament pools materially change a saved report. Explain what changed, let the player rerun and suppress duplicate alerts.

**Pilot gate** — Test hidden-information boundaries, reconnect, timeout, completion and opt-out. Measure completed games, retries of a decision and subsequent team changes. Evaluate tactical feedback against held-out human-reviewed examples before claiming coaching quality.

## Measurement after P0/P1

- Compare weekly weighted tool outcomes by client and requested format. Count probes separately. A resource fetch can be cached and does not establish that a view rendered. Test real host rendering, theme changes, recalculation and model context in ChatGPT, Claude and VS Code.
- In Analytics Engine, group mcp_request HTTP 400s by blob1 (method), blob3 (family) and blob4 (protocol bucket and SDK error code). Exclude blob5 = 'probe'. Reproduce the largest category with a fixture before changing transport validation.
- For tool_call, blob8 = 'probe' marks self-declared diagnostic traffic. Unmarked automation may remain. Staging uses a separate dataset. Avoid raw team contents, prompts, identifiers and user-provided headers in usage telemetry.
- Track jobs from submission to result, cancellation or expiry. Separate test runs from the pilot. Review completion and cost before raising limits.
