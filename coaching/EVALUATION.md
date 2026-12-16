# Does the coaching help?

**Local research build · 14 December 2026 · hosted-v6.** The coach can help a player rehearse a different line on a difficult board. A better simulator result is evidence for trying the line. Whether a person learns to choose better on a different board is still open. The [offline study](#player-study) measures that separately.

After [local setup](README.md#rebuild), `bun run coach:walkthrough` creates a two-turn example at `coaching/.cache/walkthrough.html`. For an open-ended session run `bun run coach:hosted-demo --practice`. The [practice guide](HOSTED.md#try-a-decision) walks through a game. The [opening audit](QUALITY.md) covers team plans and turn one.

## Repeated coaching

The key test is whether taking a second or later suggestion helps. Against the tempo and control bots, repeated coaching earned **4.8 percentage points more than taking the first suggestion alone**. It earned 22.4 points more than the unaided bot. The experiment starts from team preview and plays to completion, so a change on turn two can create an entirely different turn three.

| Player policy on turns 2–5 | Simulated score | Repeated coaching minus this policy, points (95% interval) | Games improved / worsened by repeated coaching |
| --- | ---: | ---: | ---: |
| Unaided balanced pilot | 46.3% | +22.4 [16.2, 28.7] | 149 / 9 |
| Immediate attack heuristic | 48.1% | +20.7 [13.8, 28.4] | 150 / 21 |
| Follow the first rehearsal only | 63.9% | +4.8 [2.4, 7.5] | 34 / 4 |
| Follow each rehearsal | 68.8% | — | — |

The evaluation used 26 additional public matchups, excluding players and six-species rosters shared with fitting or the first public simulation test, and rosters from the expanded tournament pool. Both teams took each role, in both seats, against two opponent policies on three seeds. That gives 624 matched games per policy, 2,496 in total. Everyone used the same opening play. The coach considered 1,943 move decisions and changed 441 of them across 319 games. Only 95 games involved multiple changes. The first-suggestion arm must reach the exact same board at the first change. Games ending early and games with no advice stay in the denominator.

The extra gain over a single suggestion was 4.2 points against tempo and 5.4 against control. The new boards use estimated teams and the same simulator family throughout. Both opponents use related heuristics. These results measure how a bot performs when it follows advice perfectly. A person may prefer a better starting play, misunderstand the explanation or face a much less predictable reply.

### Opponent that searches for replies

After the heuristic runs, a stress test kept those 26 matchups and both directions and seats, replaced the rival with Champions Lab’s sampled search pilot and used one new seed for each configuration. The rival compares up to eight joint actions against four replies in two sampled worlds, including a follow-up turn. It uses the Lab’s fitted evaluator and equal weights on expected and worst-case outcomes. Its preview remains fixed. It shares the engine, open sheets and spread prior with the coach. This is a change of policy on familiar teams, not a second independent sample of teams.

| Stress test, 104 games per policy | Score | Repeated coaching minus this policy, points (95% interval) |
| --- | ---: | ---: |
| Unaided balanced pilot | 37.5% | +19.2 [9.6, 28.8] |
| Immediate attack heuristic | 32.7% | +24.0 [12.5, 35.6] |
| First rehearsal only | 49.0% | +7.7 [2.9, 13.5] |
| Repeated coaching | 56.7% | — |

Of 373 eligible moves, 81 changed across 57 games. There were multiple changes in only 18 games. Compared with following one suggestion, eight games improved and none regressed. With this small sample, a zero count does not rule out harmful recommendations. Across the two repeated-coaching tests all 2,912 games completed without a rejected choice or fallback. Both tables use paired bootstrap intervals grouped by matchup.

## Changing a single decision

The independent evaluator stops at a particular move in a new game. The coach replays the player's prefix and sees its side of the log, legal commands and open sheets. It samples opposing reserves and stat points. Only the evaluator keeps the actual simulated starting state. It forks that state, fixes the same opposing first command and random seed in each arm, and finishes the game with fresh pilots. Eight pairs per decision, evenly split between tempo and control opponents. A win scores one, a draw half and a loss zero.

`Original` keeps the balanced pilot's command. `Attack` uses Champions Lab's immediate attacking heuristic. `Coach` takes the candidate only for a `rehearse` verdict. The experimental policy substitutes the full replay forecast and defensive reply model for the simpler search. Every eligible decision counts, including abstentions. Each arm changes only this decision. Later actions respond to the resulting position.

| Evaluation | Decisions / pairs | Original | Attack | Full model | Coach | Coach − original, percentage points (95% interval) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tournament, offsets 11–12 | 223 / 1,784 | 43.3% | 48.3% | 54.0% | 56.4% | +13.1 [8.7, 18.2] |
| Tournament, offsets 13–14 | 215 / 1,720 | 52.4% | 54.0% | 61.4% | 61.5% | +9.1 [5.7, 13.2] |
| Public sheets and leads | 79 / 632 | 48.7% | 44.8% | 55.5% | 57.3% | +8.5 [2.0, 16.9] |
| Later turns, unfamiliar reserves and spreads | 83 / 664 | 49.5% | 47.1% | 54.4% | 55.3% | +5.7 [1.6, 10.6] |

The first three runs informed policy selection. On the last rotation the simpler coach scored 8.1 points above attacking [3.7, 12.8] and 0.9 above the full model [−0.5, 3.1]. The richer model's additional complexity has no clear decision benefit here. The coach recommended a change on 17 of those 83 decisions. Ten improved, five tied and two regressed on their eight-game averages. Both regressions involved choosing whether to Protect. One change lost a friendly Pokémon immediately in 19 of 24 coaching simulations compared with nine for the original play. The lesson now calls out that cost explicitly.

- The first two rotations use turns 2 and 4, both seats and 32 tournament sheets. The last uses offset 15, turns 3 and 5, the rival's two omitted reserves, a 20 HP / 32 offense / 14 Speed spread and a pressure pilot for follow-ups. These are different pairings of familiar teams. Games ending before the target move excluded 33, 41, 5 and 45 attempts respectively.
- The public audit uses 42 game-one matchups with available open sheets and leads. It removes training overlaps and avoids repeated players, repeated six-species rosters and the tournament cohort. It fills the two reserve slots in sheet order and assigns 18 HP / 28 offense / 20 Speed. Both sides use bots. No human turn choices or winner enter the simulated games. Of 140 candidate sets, 54 overlapped, three were unsupported and 41 failed the original validation.
- Intervals use 2,000 seeded bootstrap resamples of entire matchups, preserving both seats, turns and paired rolls. The audit also prints intervals grouped by the player's roster. Reused teams, common engine mechanics, pilot biases and inferred spreads limit generalization. The intervals do not cover model selection or play against people.
- Earlier runs skipped setting one or both bots' seats before reading the opening switches. Those estimates were discarded. All reported simulations initialize each pilot before processing the leads. The study uses the same corrected referee. The original selection sets and the later-turn rotation were rerun after this fix.

### When the coach stays quiet

Across all four runs, the alternative improved / tied / worsened the eight-game average as follows. These pooled counts include policy selection data and repeated rosters. They describe behavior on the audit cases.

| Verdict | Decisions | Improved | Tied | Worsened |
| --- | ---: | ---: | ---: | ---: |
| Rehearse the change | 146 | 109 | 27 | 10 |
| Mixed | 395 | 61 | 292 | 42 |
| Unreliable execution | 30 | 3 | 24 | 3 |
| Keep the original for this comparison | 25 | 7 | 8 | 10 |
| No comparison | 4 | — | — | — |

Declining to recommend a change misses some good alternatives. Trying every candidate regardless of verdict scored 58.9% on the later-turn rotation, higher than the cautious policy's 55.3%. Recommending every change also exposes the player to more bad changes. Keep the distinction between a useful experiment and a suggested move. The original outscoring one alternative in rehearsal is particularly weak evidence that it is the best play.

## How a lesson works

1. Reproduce the decision from the verified path. Stop before either current command. Use the player's known team and the visible opponent sheet. Abort comparisons for unsupported identity changes. Never send a future turn, the opponent's private choices, the true hidden stat points or the winner to the search.
2. Try legal one-slot changes plus a joint attack. Compare six paired two-turn samples per change. Require all six to run and the change to take effect in at least three. Score unfinished positions with a replay-fitted model using remaining HP and surviving Pokémon. A requested `whatif` goes straight to confirmation.
3. Re-evaluate the two leading candidates and the attack when available on ten fresh sampled worlds each. Rank by endgame points plus 0.2 times the initial short-term gain. Confirm one locked alternative on 24 more paired endgames. The opposing policies use pressure or a greedy opening followed by balanced play. Opposing stat templates cover fast, bulky and intermediate spreads. These are assumptions, not estimates of the actual player's spread.
4. Recommend rehearsal only with at least 15 observed executions, ≥0.125 average gain, at least four more improvements than regressions, no negative split against either reply style, and at most two fewer net knockouts across all sampled two-turn windows. For a supported original, require the reverse score and count margins with neither split positive. Otherwise mark mixed or unreliable, or abstain when simulation or identity checks fail. These thresholds guide practice. They are not significance tests.
5. Explain the tradeoff, show a sample response and follow-up, and include an adverse line when one occurred. Verify the retry prefix against the original exercise and discard the old suffix. A different seed or rival may change the answer.

## Replay models

The input is public [Pokémon Showdown replay data](https://github.com/smogon/pokemon-showdown-client/blob/master/WEB-API.md#replay-search), interpreted with the [battle protocol](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIM-PROTOCOL.md) and the pinned Champions Lab parser. The model never uses a player name or identifier as a feature.

- The existing M-C archive had 15,694 files. Only the preassigned training partition was eligible, comprising 7,828 games in 3,623 sets. The internal chronological split reserved 725 sets for tuning. The Lab development and holdout results remain untouched. Fitting used 5,908 eligible games in 2,766 sets from 14–24 November UTC.
- The M-D sample covers 2–13 December UTC. Each six-hour window uses one page of public search results, up to nine two- or three-game player pairs, one appearance per pair and at most four per player. This is a convenience sample of uploaded best-of-three games. It favors identifiable series near the end of each window. Of 899 games, 833 in 358 sets were usable. Exclusions were 25 invalid records, 20 Illusion games, 11 short games and 10 timeouts.
- The strict M-D subset removes an entire set if either player or either six-species combination appeared in fitting. It has 320 games in 138 sets. Repeated players within a test split can still correlate outcomes.
- Three ridge logistic regressions use penalty 5. The value model predicts a player-one victory from side differences. The other targets are an observed shield attempt when a shield is listed and a voluntary switch with bench capacity. A knockout before acting is a non-event. The log cannot tell us the player's unexecuted intention. Exclude the final incomplete action turn on resignation. Positions start at turn two. Fitting used 37,203 positions, 98,351 shield opportunities and 99,910 switch opportunities.

The table gives **Brier score**, the mean squared probability error. Lower is better. Each cell compares a small fitted baseline with the extended model. The value baseline uses HP and surviving Pokémon. Action baselines use HP, recent shielding and whether a reserve or shield is available. The full models add public matchup, speed, status, ally, field and recent-action features.

| Target | M-C tuning, 1,456 games | M-D test, 833 games | M-D strict subset, 320 games | M-D full minus baseline, 95% interval by set |
| --- | ---: | ---: | ---: | ---: |
| Winner | .18729 → .17152 | .18422 → .17051 | .18354 → .16897 | [−.01928, −.00808] |
| Shield attempt | .13370 → .12655 | .13274 → .12320 | .12618 → .11736 | [−.01108, −.00804] |
| Voluntary switch | .11095 → .10616 | .11105 → .10630 | .10766 → .10320 | [−.00572, −.00379] |

The M-D test contains 5,098 positions, 13,111 shield and 13,802 switch opportunities. At the coach's 20% cue threshold, shields occurred in 30.7% of flagged cases and 10.2% of others. Switches occurred in 27.3% and 9.6% respectively. Treat those events as plausible responses. Most flagged opportunities still ended another way. The much smaller M-C strict subset had 57 games. Its three intervals crossed zero and its extended switch model was slightly worse.

Use the compact model for search and the richer forecasts as contextual cues. Before trying a larger learned policy, gather player feedback on false advice and evaluate against independent expert decisions. More accurate move imitation alone would not establish better coaching.

## Player study

**No human scores have been collected.** Use `bun run coach:study pack` after the two tournament impact runs. Give an opted-in participant only the generated `coaching/.cache/study.html`. Keep its matching `study-key-<packet>.json` with the organizer. Use a single packet for the pilot. The file is self-contained, needs no account, makes no network requests and keeps progress in the tab. Reloading discards progress and creates a new assignment on restart. Participants should complete one session and share an exported answer file only if they choose. Store those files privately, outside version control.

- Four initial decisions establish a baseline. Each participant is randomly assigned once to explanations or a neutral second look on four practice boards. The first choice locks before feedback. Four new boards then test unaided transfer. Each phase includes one case per skill, two rehearsal verdicts and two other verdicts. The 24 six-species rosters do not repeat.
- Potential questions require an absolute score gap of at least 0.25 on the original eight pairs and 0.1875 on 64 additional pairs. Larger gaps rank first within a skill regardless of which play wins. The key uses 128 separate pairs for each locked question, alternating tempo/control opponents and balanced/pressure continuations. These deliberately diagnostic cases are unrepresentative of average ladder decisions.
- The primary outcome is the between-group difference in mean change from baseline to unaided transfer. Each choice earns its simulated endgame score minus the midpoint of that question's two scores. This weights a close call less than a large miss. The report separately shows change on assisted questions and the share of helpful ratings. Bootstrap intervals resample participants within arms, conditional on these questions. With fewer than two responses per arm no interval is shown.
- The scorer checks packet identity, completeness, answer order, duplicate session IDs, allowed fields and rating eligibility. The worksheet is an offline pilot, with no tamper protection, cross-session identity check or dropout tracking. A player can inspect the embedded explanations. The key is a simulated utility measure, not an expert answer. No inference about live match wins, long-term retention or a person's ability follows from a single session.

For the first player round, collect independent tactical reviews of the flagged risks before looking at outcomes. Ask participants to describe which opposing reply would invalidate their preferred line. Record legal errors and harmful confidence separately. Treat immediate agreement with the coach as secondary. A broader rollout needs positive unaided transfer on a fresh packet and a review of the mistakes, especially repeated Protect decisions and sacrifices.

## Practice eligibility

The [official M-D eligibility table](https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf/en/pokemon.html) uses species/form code `0670-005` with the display name Floette. The pinned simulator maps index 5 to Floette-Eternal. The local correction applies only when both the original list digest and simulator form mapping match. The Worker keeps its original learnset provider.

The [practice additions](eligibility.ts) are 19 species/move pairs checked against the simulator and the Champions AttackDex. Both the regulation validator and pinned simulator still have to accept every complete team. The original 32 tournament sheets stay in the audit. Practice accepts 39 of 40. The missing sheet needs Storm Drain support in the planner’s damage model. The same changes restored 50 of 280 public sheets, increasing passes from 223 to 273 with zero previously accepted sheets lost. That sample guided these repairs, so it measures compatibility on known inputs.

| Species | Champions AttackDex verification |
| --- | --- |
| Aegislash | [Poltergeist](https://www.serebii.net/attackdex-champions/poltergeist.shtml) |
| Crabominable | [Mach Punch](https://www.serebii.net/attackdex-champions/machpunch.shtml) |
| Floette-Eternal | [Chilling Water](https://www.serebii.net/attackdex-champions/chillingwater.shtml), [Draining Kiss](https://www.serebii.net/attackdex-champions/drainingkiss.shtml), [Trick](https://www.serebii.net/attackdex-champions/trick.shtml) |
| Greninja-Bond | [Flip Turn](https://www.serebii.net/attackdex-champions/flipturn.shtml) |
| Medicham | [Coaching](https://www.serebii.net/attackdex-champions/coaching.shtml) |
| Meganium | [Dazzling Gleam](https://www.serebii.net/attackdex-champions/dazzlinggleam.shtml), [Earth Power](https://www.serebii.net/attackdex-champions/earthpower.shtml) |
| Pyroar | [Scorching Sands](https://www.serebii.net/attackdex-champions/scorchingsands.shtml) |
| Raichu | [Drain Punch](https://www.serebii.net/attackdex-champions/drainpunch.shtml) |
| Regice | [Mirror Coat](https://www.serebii.net/attackdex-champions/mirrorcoat.shtml) |
| Sceptile | [Earth Power](https://www.serebii.net/attackdex-champions/earthpower.shtml) |
| Starmie | [Liquidation](https://www.serebii.net/attackdex-champions/liquidation.shtml) |
| Staraptor | [Blaze Kick](https://www.serebii.net/attackdex-champions/blazekick.shtml) |
| Swampert | [Wave Crash](https://www.serebii.net/attackdex-champions/wavecrash.shtml) |
| Typhlosion-Hisui | [Mystical Fire](https://www.serebii.net/attackdex-champions/mysticalfire.shtml) |
| Venusaur | [Sludge Wave](https://www.serebii.net/attackdex-champions/sludgewave.shtml) |
| Zangoose | [Fake Out](https://www.serebii.net/attackdex-champions/fakeout.shtml) |

## Repeat the experiments

Use the [pinned Lab and simulator setup](README.md#rebuild) and the same public snapshot for exact reproduction. If the coaching cache predates this change, rerun `bash coaching/setup.sh` to generate the additional declarations. The fitted weights are included, so ordinary practice, tests and tournament audits need no replay archive.

```sh
bun run coach:test
bun run coach:walkthrough
bun run coach:impact smoke
bun run coach:impact confirm
bun run coach:impact replicate
bun run coach:impact challenge
bun run coach:study pack
# After participants voluntarily return exports from the same packet
bun run coach:study score /private/path/decisions-*.json
```

For a new fit, point `MC` to the existing Champions Lab archive with its original `_split.json`. The sampler needs Python 3.9+ and a private directory outside this repository. Use the same directory to resume. It requests public replays serially with at least 1.25 seconds between requests and backs off on rate limits. Search pages can change and replays can disappear. The sampler removes spectator/chat events and skips password-protected and private records. Raw records still contain player handles. Do not commit, publish or serve the raw data. The fit command creates a new file exclusively and leaves the shipped weights untouched.

```sh
MC="$HOME/champions/replays/gen9championsvgc2026regmcbo3"
PRIVATE="$(mktemp -d)"
MD="$PRIVATE/md"
python3 coaching/research/sample.py "$MD"
bun run coach:fit train "$MC" "$PRIVATE/model.json"
cmp coaching/weights.json "$PRIVATE/model.json"
bun run coach:fit test "$MD" coaching/weights.json "$MC"
bun run coach:coverage "$MD" "$MC"
bun run coach:impact public "$MD" "$MC"
bun run coach:sequence "$MD" "$MC"
bun run coach:sequence "$MD" "$MC" --search
```

The fit and evaluation commands print aggregate counts, fingerprints, Brier score, log loss, ten-bin calibration and paired intervals. Impact runs store data in `coaching/.cache/impact-*`. Public runs omit per-case boards and names. The sequence experiment prints only aggregate results. Research components never run as part of a production MCP request.

| Reference | Digest or revision |
| --- | --- |
| Lab | `c09cc57064f107b84f156f72510e05e98fd66430` |
| Showdown | `7aa073fb2e466ad984fa24619312f87e42543a46` |
| Tournament pool | `46996b7df9fcfe8376a3c7976117caa94ccf66f4af098bee29bb88b16889d6c4` |
| M-D sample ID digest | `68b387f2b91cf6af359bfa2756c0083b574f524821a43778a11a5d1df962a9bd` |
| `weights.json` byte SHA-256 | `7ac2ff8bcc49adc5fa1716361dbc12855ef85a56fd97923b962598d7d0638ab0` |
