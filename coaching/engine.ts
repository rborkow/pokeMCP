import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAMPIONS_FORMAT_ID, championsDex, Teams, TeamValidator } from "#lab/showdown";
import { heuristicPlayer, makeHeuristicFactory } from "#lab/sim/heuristic-player";
import { runGame } from "#lab/sim/runner";
import { assertNature, assertStatPoints, championsStats } from "#lab/stats";
import { type PokemonSet, parseTeamInput, toPacked } from "#lab/team";
import { championsGeneration } from "../src/connector/champions-calc.js";
import { loadCalc } from "../src/connector/matchup.js";
import { planMatchup } from "../src/connector/plan.js";
import { toID } from "../src/data-loader.js";
import { loadRegulation } from "../src/regulations/loader.js";
import { validateTeamForRegulation } from "../src/regulations/validator.js";
import { practiceAdditions, practiceLearnset } from "./eligibility.js";

export const hash = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = (path: string) => readFileSync(join(__dirname, ".cache", path), "utf8").trim();
const legal = JSON.parse(read("snapshot/legal.json"));
type SheetRow = {
    event_id: string;
    event_date: string;
    name: string;
    regulation_id: string;
    placing: number;
    team_json: string;
};
type Slot = { id: string; item: string | null; ability: string; moves: string[]; nature: string };
const events: SheetRow[] = JSON.parse(read("snapshot/events.json"))[0].results;
function slots(row: SheetRow): Slot[] {
    try {
        const items = JSON.parse(row.team_json);
        return Array.isArray(items) && items.every((m) => m && typeof m.id === "string")
            ? items
            : [];
    } catch {
        return [];
    }
}
const format = "champions-regmd";
if (
    legal.regulationId !== format ||
    CHAMPIONS_FORMAT_ID !== "gen9championsvgc2026regmd" ||
    !legal.pokemon.includes("Heatran")
)
    throw Error("Wrong rules snapshot");
// The official M-D table displays "Floette" for 0670-005. The name-only
// cache drops the form number. Apply that one correction only to the verified
// table, retaining the original cohort for reproducible historical audits.
export function practiceNames(names: string[]) {
    const species = championsDex.species.get("Floette");
    if (
        hash(names) !== "c010874ea9c9c0a4877d9758d47e5895e7d9cc54214c6aae0991cbf40c8f7155" ||
        species.num !== 670 ||
        species.formeOrder?.[5] !== "Floette-Eternal"
    )
        return names;
    return names.map((name) => (name === "Floette" ? "Floette-Eternal" : name));
}
const practiceLegal = { ...legal, pokemon: practiceNames(legal.pokemon) };
type Cohort = "practice" | "audit";
const rules = (snapshot: typeof legal) =>
    loadRegulation(format, {
        POKEMON_STATS: { get: async () => snapshot },
    } as unknown as Env);
const regulations = { practice: rules(practiceLegal), audit: rules(legal) };
export const provenance = {
    format,
    engine: read("current/vendor/SHOWDOWN_SHA"),
    lab: read("current/LAB_SHA"),
    legality: hash([practiceLegal, practiceAdditions]),
    asOf: legal.fetchedAt,
    pool: hash(events),
    policy: "paired-v1",
    planner: hash(
        ["plan", "matchup", "champions-calc"].map((f) =>
            readFileSync(join(__dirname, "../src/connector", `${f}.ts`), "utf8"),
        ),
    ),
};
export const auditProvenance = { ...provenance, legality: hash(legal) };
export type Team = PokemonSet[];
export async function validate(team: Team, cohort: Cohort = "practice") {
    if (team.length !== 6) throw Error("Provide six complete sets");
    for (const m of team) {
        if (!m.ability || !m.nature || !m.moves.length || m.level !== 50 || !m.evs)
            throw Error("Provide ability, nature, moves and stat points at level 50");
        assertStatPoints(m.evs);
        assertNature(m.nature);
        if (
            [m.species, m.ability, m.nature, m.item, ...m.moves].some(
                (x) => x && /[|\]\r\n]/.test(x),
            )
        )
            throw Error("Invalid set field");
    }
    const result = validateTeamForRegulation(
        team.map((m) => ({ ...m, moves: m.moves!, pokemon: m.species })),
        await regulations[cohort],
        cohort === "practice" ? practiceLearnset : undefined,
    );
    const problems =
        new TeamValidator(CHAMPIONS_FORMAT_ID).validateTeam(Teams.unpack(toPacked(team))) || [];
    if (!result.ok && !problems.length)
        throw Error(
            `The simulator accepts this sheet, but the coaching validator disagrees. It was excluded. ${result.errors.join(" ")}`,
        );
    if (!result.ok || problems.length) throw Error([...result.errors, ...problems].join(" "));
    return team;
}
export async function parse(paste: string) {
    return validate(parseTeamInput({ paste }));
}
export async function buildPool(cohort: Cohort = "practice") {
    const entries = [];
    const rejected = [];
    const gen = championsGeneration((await loadCalc()).calc);
    const marked = new Set(
        events
            .filter((e) =>
                slots(e).some((m) =>
                    [
                        "heatran",
                        "regieleki",
                        "regidrago",
                        "latias",
                        "dondozo",
                        "terrakion",
                        "virizion",
                        "regirock",
                        "registeel",
                    ].includes(m.id),
                ),
            )
            .map((e) => e.event_id),
    );
    for (const row of events) {
        try {
            if (
                row.event_date < "2026-12-02" ||
                row.event_date >= "2027-03-03" ||
                !(
                    row.regulation_id === format ||
                    (/\breg m-d\b/i.test(row.name) && marked.has(row.event_id))
                )
            )
                throw Error("Unconfirmed regulation");
            const team = await validate(
                slots(row).map((m) => {
                    const species = championsDex.species.get(m.id);
                    if (!species.exists) throw Error("Unknown species");
                    if (!m.ability || !gen.abilities.get(toID(m.ability)))
                        throw Error("Unsupported planner ability");
                    const stat = species.baseStats.atk > species.baseStats.spa ? "atk" : "spa";
                    return {
                        species: species.name,
                        item: m.item || "",
                        moves: m.moves,
                        ability: m.ability.trim(),
                        nature: m.nature,
                        evs: { hp: 2, [stat]: 32, spe: 32 },
                        level: 50,
                    };
                }),
                cohort,
            );
            entries.push({
                id: `${row.event_id}-${row.placing}`,
                event: row.event_id,
                date: row.event_date,
                sourceFormat: row.regulation_id,
                team,
            });
        } catch (e) {
            rejected.push({ sheet: `${row.event_id}-${row.placing}`, reason: String(e) });
        }
    }
    if (!entries.length) throw Error(`No verified M-D sheets: ${rejected[0]?.reason}`);
    return { entries, rejected };
}

export type Input = {
    paste: string;
    opponent?: string;
    sheet?: string;
    seed: number;
    rounds: number;
};
export async function resolve(input: Input) {
    const mine = await parse(input.paste);
    if (Boolean(input.opponent) === Boolean(input.sheet))
        throw Error("Choose an opponent paste or one sheet ID");
    const sheet = input.sheet
        ? (await buildPool()).entries.find((e) => e.id === input.sheet)
        : undefined;
    const foe = input.opponent ? await parse(input.opponent) : sheet?.team;
    if (!foe) throw Error("Unknown or quarantined opponent");
    return { mine, foe, sheet };
}
export const assumptions =
    "Tournament sheets omit points. Assigned 32 Speed, 32 to the higher base attack (special on ties), 2 HP. M-C source labels require an M-D event title and a newly eligible species in the event.";
function member(m: PokemonSet) {
    return { ...m, moves: m.moves!, pokemon: m.species, item: m.item || "none", statPoints: m.evs };
}
function speed(m: PokemonSet) {
    return championsStats(championsDex.species.get(m.species).baseStats, m.evs!, m.nature).spe;
}

export async function plan(mine: Team, foe: Team) {
    const result = await planMatchup(
        { format, team: mine.map(member), opponent: foe.map(member) },
        { POKEMON_STATS: { get: async () => null } } as unknown as Env,
    );
    if (result.ok === false) throw Error(result.message);
    return result.data;
}

export async function report(input: Input) {
    const { mine, foe, sheet } = await resolve(input);
    const { lead, back } = await plan(mine, foe);
    const candidates = [
        [...lead.indices, ...back.indices],
        [...back.indices, ...lead.indices],
    ];
    const options = [];
    for (const slots of candidates) {
        const team = [...slots, ...mine.map((_, i) => i).filter((i) => !slots.includes(i))].map(
            (i) => mine[i],
        );
        const games = [];
        for (let i = 0; i < input.rounds; i++) {
            const seed = input.seed + i;
            const persona = i % 2 ? "pressure" : "balanced";
            const bot = makeHeuristicFactory("sample", persona);
            for (const reverse of [false, true]) {
                const g = reverse
                    ? await runGame(foe, team, seed, bot, heuristicPlayer)
                    : await runGame(team, foe, seed, heuristicPlayer, bot);
                const outcome =
                    g.winner === "tie"
                        ? "tie"
                        : g.winner === (reverse ? "p2" : "p1")
                          ? "win"
                          : "loss";
                games.push({
                    seed,
                    persona,
                    seat: reverse ? "p2" : "p1",
                    opposingLead: reverse ? g.p1Lead : g.p2Lead,
                    outcome,
                    turns: g.turns,
                });
            }
        }
        const wins = games.filter((g) => g.outcome === "win").length;
        const losses = games.filter((g) => g.outcome === "loss");
        options.push({
            lead: team.slice(0, 2).map((m) => m.species),
            back: team.slice(2, 4).map((m) => m.species),
            baseFieldSpeed: team.slice(0, 2).map(speed),
            wins,
            losses: losses.length,
            ties: games.length - wins - losses.length,
            exampleLoss: losses[0],
            games,
        });
    }
    return {
        provenance,
        seed: input.seed,
        rounds: input.rounds,
        opponent: hash(foe),
        sheet: sheet?.id,
        date: sheet?.date,
        sourceFormat: sheet?.sourceFormat,
        assumptions: sheet ? assumptions : "Both teams supplied.",
        interpretation:
            "Bot outcomes only. First lead from plan_matchup, second swaps both back slots forward. Each seed plays both seats against a sampled bring. Speed before item, ability or field effects. Rerun with the same inputs to replay.",
        options,
    };
}
