# Hosted coaching prototype

This service runs locally with the simulator and snapshot from the [pilot setup](README.md#rebuild). It opens no public port and makes no changes to the MCP server. The demo uses a temporary in-memory database. It prints the report and your side of the practice game to the terminal.

## Try a decision

Run from the repository root with the prepared coaching cache.

```sh
bun run coach:hosted-demo --practice
bun run coach:hosted-demo --team six.txt --revision edit.txt --practice
bun run coach:hosted-demo --team six.txt --opponent rival.txt
bun run coach:test
```

Paste files use six complete level-50 Showdown sets with Champions stat points on the EVs lines. Without a team file the demo uses an eligible tournament roster. Supply either an opponent paste or a tournament ID via `--sheet`. Omit both for up to four distinct events, excluding duplicate rosters and your own six. This is a small sample of tournament teams. It has no ladder usage weighting.

Start with the weakest matchup. Play the original command, look at the field and remaining HP, then use `undo` to try the proposed change. Check whether the threatened Pokémon survives and whether its partner pays a cost. Use `reset` to replay the opening, `swap plan` to try the other four or lead pair, `next` to cycle opponents, `revision` to toggle teams and `quit` to exit. Changing plans, opponents or teams clears the current path. Each team's drill uses its own difficult example. Use the paired edit results for matched comparisons.

## How to read the evidence

- The planner proposes four. Screening also tries its back pair up front and the next ranked group of four. Opposing formations use a support and offensive stat heuristic and a second group covering the remaining slots. They are hypotheses about what the opponent might bring.
- Each plan faces both opponent openings, two opposing pilot styles and both player seats. Sheet tests also vary the inferred spread between fast and bulky. Explicit sets keep their supplied points. The player pilot remains balanced.
- One seed screens candidates. The best alternate faces the planner on two fresh seeds. A win scores one point and a tie scores half. The alternate must gain points, improve at least three more scenarios than it worsens and avoid reversals across the reported splits or simulator fallbacks. This is a conservative decision rule with no statistical confidence claim.
- The drill targets the weaker opposing opening. It prefers a loss where the other plan won. Early losses count the first friendly faint by turn two. A faint alone cannot establish why a game was lost. Damage and speed estimates describe individual matchups before partner actions.
- Up to eight legal options per slot compete on the example, changing one action at a time. Ties favor more opposing knockouts and later friendly losses. Four new seeds compare the chosen line to the original. A positive result gets one extra seed across styles, seats and applicable spreads. These games share conditions and can reward predictable bot play.
- Edits replan both teams. Two additional seeds evaluate the chosen plans against identical conditions. Check per-opponent gains, losses and reversals. A change in score can come from either the team or its new plan. Set changes are compared by slot.

## Service contract

`HostedCoach` in [hosted.ts](hosted.ts) takes a private SQLite path and an async authenticator returning a stable, trusted principal or null. Its Fetch handler accepts JSON requests. An adapter must verify identity before returning a principal. The demo's constant identity and the tests' mock identities are only for isolated local calls.

| Request | Purpose |
| --- | --- |
| GET /sheets | Eligible opponent IDs, species and snapshot metadata |
| POST /reports | Submit paste, optional revision, optional opponent or sheet, and optional seed from 1 to 60000. Identical active or completed submissions reuse an owner-scoped ID. |
| GET /reports | List your jobs with expiry and progress in completed opponents |
| GET /reports/:id | Read status and the completed report, including firstDrill and per-plan drill numbers |
| POST /reports/:id/practice | Send a drill number and optional path array of complete choices after preview. Resend a shorter prefix to rewind. Review retry indices are zero-based prefix lengths. |
| POST /reports/:id/cancel | Stop pending work |
| DELETE /reports/:id | Stop work and delete the report and drills |

One service process owns one database. Interrupted jobs restart on open if the model still matches. The default limits are two outstanding reports per owner, eight total, one analysis process with a 90-second deadline and 512 MiB V8 old-space limit, and 16 stored reports per owner or 128 total. Practice accepts 64 decisions per path, one simultaneous request per principal and four total. Each replay starts from the recorded seed. The simulator can print a late-close warning when a partial session ends.

Reports expire one hour after submission. Reads enforce expiry and a sweep removes expired rows while the service is running. SQLite stores pending pastes and completed drill sets in plaintext. Use a private directory. Deletion does not cover backups. No external identity provider, public rate limiter, encryption service or deployment is configured. Human-player evaluation, load testing and a data retention decision remain open before public use.
