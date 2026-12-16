import { innerSplit } from "#lab/replays/inner";
import { type ReplayRecord, SIDES, toId } from "#lab/replays/parse";
import { championsDex } from "#lab/showdown";
import { buildPool, hash, type Team, validate } from "../engine.js";
import { disjoint, load } from "./corpus.js";

function sets(game: ReplayRecord, side: "p1" | "p2") {
    return game.sheets[side].map(({ species, item, ability, nature, moves, level }) => {
        const base = championsDex.species.get(species).baseStats;
        // A fourth template intentionally outside the coach's spread prior.
        return {
            species,
            item,
            ability,
            nature,
            moves,
            level,
            evs: { hp: 18, spe: 20, [base.atk > base.spa ? "atk" : "spa"]: 28 },
        };
    });
}

// Select the open sheets and game-one leads alone. Do not reconstruct a
// winner's hidden sets or infer the two reserves from later appearances.
async function sources(directory: string, older: string) {
    const groups = await load(directory, "test");
    const train = innerSplit(await load(older, "train")).fit;
    const candidates = Array.from(disjoint(train, groups).values())
        .map((games) => games.find((r) => r.gameNumber === 1))
        .filter((r): r is ReplayRecord => Boolean(r?.openSheets))
        .sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
    return { groups, candidates };
}

export async function coverage(directory: string, older: string) {
    const { candidates } = await sources(directory, older);
    const counts = { teams: 0, original: 0, practice: 0, added: 0, lost: 0 };
    for (const game of candidates)
        for (const side of SIDES) {
            counts.teams++;
            const team = sets(game, side);
            const ok = (cohort: "audit" | "practice") =>
                validate(team, cohort).then(
                    () => true,
                    () => false,
                );
            const a = await ok("audit");
            const b = await ok("practice");
            counts.original += Number(a);
            counts.practice += Number(b);
            counts.added += Number(b && !a);
            counts.lost += Number(a && !b);
        }
    return counts;
}

if (require.main === module)
    coverage(process.argv[2], process.argv[3]).then((result) =>
        console.log(JSON.stringify(result)),
    );

export async function lineups(directory: string, older: string, reserve = false) {
    const { groups, candidates } = await sources(directory, older);
    const six = (team: { species: string }[]) => hash(team.map((m) => toId(m.species)).sort());
    const pool = await buildPool("audit");
    const used = new Set(pool.entries.map((e) => six(e.team)));
    // Lock the original 42 pairs first. The repeated-advice study gets only
    // the remaining players and species combinations, including newly
    // admissible sheets. No future commands or revealed reserves are used.
    async function select(cohort: "audit" | "practice") {
        const result: { mine: Team; foe: Team; slots: number[]; opponent: number[] }[] = [];
        const skipped = { duplicate: 0, unsupported: 0, illegal: 0 };
        for (const game of candidates) {
            const tags = SIDES.flatMap((s) => [six(game.sheets[s]), hash(toId(game.players[s]))]);
            if (tags.some((t) => used.has(t)) || new Set(tags).size !== tags.length) {
                skipped.duplicate++;
                continue;
            }
            if (
                SIDES.some(
                    (s) =>
                        game.leads[s].a === null ||
                        game.leads[s].b === null ||
                        game.sheets[s].some((m) => !m.nature || toId(m.ability) === "illusion"),
                )
            ) {
                skipped.unsupported++;
                continue;
            }
            const preview = (s: "p1" | "p2") =>
                [...new Set([game.leads[s].a!, game.leads[s].b!, 0, 1, 2, 3, 4, 5])].slice(0, 4);
            const mine = sets(game, "p1");
            const foe = sets(game, "p2");
            try {
                await validate(mine, cohort);
                await validate(foe, cohort);
            } catch {
                skipped.illegal++;
                continue;
            }
            for (const t of tags) used.add(t);
            result.push({ mine, foe, slots: preview("p1"), opponent: preview("p2") });
            if (result.length === 96) break;
        }
        const meta = {
            sets: groups.size,
            disjointWithFirstGame: candidates.length,
            skipped,
            eligible: result.length,
            hash: hash(result),
        };
        if (!result.length) throw Error(`No eligible matchups in ${candidates.length} candidates`);
        return { result, meta };
    }
    const original = await select("audit");
    if (!reserve) return original;
    for (const e of (await buildPool()).entries) used.add(six(e.team));
    return select("practice");
}
