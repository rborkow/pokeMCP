# Coaching quality audit · December 2026

Use the coach to rehearse a specific opening. Treat broad lead advice as a starting point, especially when the opponent could bring different support. No player ratings have been collected yet.

The final hosted-v4 audit simulated 11557 games including 2304 evaluation games. Both runs used the same 32 eligible tournament sheets. Each sheet appeared once on each side in each run, paired across events with a different six. The two rotations used offsets 7 and 8. The tests share teams, assumed stat spreads and simulator code. They measure transfer to a different policy within the simulator. Neither run estimates results against human players.

## Current results · hosted-v6

See [multi-turn decisions, repeated interventions and the player study](EVALUATION.md). The earlier opening results below are historical. A fixed lineup used to skip the pilot’s seat initialization at preview. The corrected pilot sees both leads from their first appearance. Use this version for all new comparisons.

On the original 32 sheets, `bun run coach:quality --confirm` and `bun run coach:quality --challenge` ran 11,419 report games and 2,304 evaluation games. There were zero invalid evaluation pairs. Cells count matchups with a better / equal / worse score for the indicated option.

| Fresh evaluation | Offset 8 | Offset 9 |
| --- | --- | --- |
| Decisive starting plan on the drill opening | 7 / 8 / 2 | 8 / 5 / 4 |
| Same plans against the rival’s four | 6 / 6 / 5 | 8 / 6 / 3 |
| Alternate when the coach flagged a rival response | 2 / 1 / 0 | 5 / 3 / 2 |
| Alternate without a warning | 7 / 13 / 9 | 5 / 8 / 9 |
| Turn-one change with positive screening result | 10 / 4 / 0 | 14 / 6 / 1 |
| Turn-one change with the stricter supported label | 4 / 2 / 0 | 6 / 1 / 0 |

Even after the pilot fix, the stricter first-turn suggestions held up better than lineup warnings. Two flagged alternatives lost ground, and twelve unflagged alternatives improved. Rehearse a different opening before deciding to change the team.

## What repeated · hosted-v4

Each cell counts matchups with a higher / equal / lower score across three new seeds in both seats. Only the rival used the tempo policy. The first two rows include only comparisons where the planner or its challenger had a clear advantage during coaching. The last two rows test a changed first turn against the original bot choice on the drill opening.

| Comparison | First rotation | Second rotation |
| --- | --- | --- |
| Selected plan vs alternative on drill opening | 9 / 3 / 2 | 11 / 6 / 0 |
| Same plans vs rival planner | 8 / 3 / 3 | 6 / 8 / 3 |
| All changes that improved the four-roll test | 11 / 3 / 1 | 10 / 5 / 1 |
| Changes passing the stricter checks | 3 / 0 / 0 | 3 / 2 / 0 |

Rival planning changed the lead pair in 56 of 64 cases. Across all 64, including ambiguous results, the starting plan did worse than the alternate in 14 cases against rival planning. Every evaluation pair ran without rejected opening commands or simulator fallback. Both rotations informed changes to the coach, so this is a regression audit. Reserve new tournaments and human evaluations for independent confirmation.

## Findings that changed the coach

- Gholdengo could win after targeting Staraptor with Shadow Ball or attempting Trick into its Mega Stone. The first line depends on a form change. The second can waste a turn. The coach now excludes direct attacks into starting type immunities and checks that an item exchange occurred.
- A winning Heatran line used Magma Storm against Flash Fire. The coach now requires direct damage from a proposed single-target attack in the example and filters moves that never executed or visibly failed.
- A small gain on four rolls sometimes reversed against tempo play. The coach now distinguishes uncertain experiments, checks the opponent declining Mega Evolution when relevant and warns if the alternate four scored higher on the drill opening.

See [the audit commands and review procedure](HOSTED.md#repeat-the-quality-audit). The run used pool `46996b7df9fcfe8376a3c7976117caa94ccf66f4af098bee29bb88b16889d6c4`, simulator `7aa073fb2e466ad984fa24619312f87e42543a46` and lab `c09cc57064f107b84f156f72510e05e98fd66430`.

## Opponent planning follow-up · hosted-v5

The coach now warns when the alternate plan has a consistent advantage against a rival selecting its own four. The original paired comparison and team edit scores are unchanged. The validation question is whether that warning predicts a better alternate under the same lineup with a tempo pilot and fresh rolls.

| Pairing rotation | Warnings | Alternate better / tied / worse after warning | Alternate better without warning |
| --- | --- | --- | --- |
| Repeat, offset 8 | 6 of 32 | 5 / 1 / 0 | 4 of 26 |
| New pairings, offset 9 | 6 of 32 | 5 / 1 / 0 | 3 of 26 |

The two runs included 11,263 coaching games and 2,304 evaluation games. Both used the same 32 sheets. Offset 9 used new pairings and evaluation seeds 10007, 12007 and 15013. There were no invalid evaluation pairs. The rival lineup is held fixed during evaluation. A warning makes a good prompt to rehearse the alternate. Seven missed cases and the absence of player ratings make an automatic switch premature.

To reproduce the historical hosted-v5 results, use commit `fe3c45f` with the same snapshot and the two audit commands above.
