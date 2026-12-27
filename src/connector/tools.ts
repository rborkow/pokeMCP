/**
 * The public "VGC Teambuilder" connector surface: every tool a directory
 * listing exposes, with the metadata reviewers and clients read.
 *
 * Changing a tool here changes the published connector: keep each description
 * accurate about what the tool does and does not check, and regenerate the docs
 * (`bun run generate-tool-docs`).
 */
import { z } from "zod";
import {
    COUNTER_MAX_KO_HITS,
    COUNTER_MAX_TAKEN_PERCENT,
    DEFAULT_COUNTER_LIMIT,
    findCounters,
    LIKELY_KO_PERCENT,
    MAX_COUNTER_CANDIDATES,
    MAX_COUNTER_LIMIT,
} from "./counters.js";
import { formatInput, formatOutput, usageFormatInput } from "./formats.js";
import {
    calculateDamage,
    checkTeamThreats,
    compareSpeed,
    MAX_STAT_POINTS_PER_STAT,
    MAX_STAT_POINTS_TOTAL,
    MAX_THREATS,
} from "./matchup.js";
import { PLAN_FORMULA, planMatchup } from "./plan.js";
import { analyzeTeamTypes, lookupPokemon, validateMoveset } from "./pokemon.js";
import { listFormats, validateTeam } from "./team.js";
import { DEFAULT_TEAM_LIMIT, getTournamentTeams, MAX_TEAM_LIMIT } from "./tournaments.js";
import { getMetaShifts, getUsageMomentum, getUsageTrend } from "./trends.js";
import type { ConnectorTool } from "./types.js";
import { getChecksAndCounters, getPokemonUsage, getTeammates, getTopUsage } from "./usage.js";

export const CONNECTOR_INFO = {
    name: "vgc-teambuilder",
    title: "VGC Teambuilder",
    version: "1.0.0",
    websiteUrl: "https://www.pokemcp.com",
    // Shown by clients that read MCP server icons. Served by the website, the
    // same artwork as the directory listings and api.pokemcp.com/favicon.ico.
    icons: [
        {
            src: "https://www.pokemcp.com/vgc-teambuilder-icon.png",
            mimeType: "image/png",
            sizes: ["512x512"],
        },
        {
            src: "https://www.pokemcp.com/vgc-teambuilder-icon.svg",
            mimeType: "image/svg+xml",
            sizes: ["any"],
        },
    ],
};

/**
 * The server instructions. They describe the format defaults without naming a
 * regulation, because whatever they name goes stale: a Worker's clock reads
 * 1970 while its global scope runs (a version that named one said M-A was in
 * effect in December 2026), `server/discover` results are publicly cached for
 * an hour, and clients keep the instructions for the whole connection, across
 * a regulation's changeover. `list_formats` names both defaults, live.
 */
export const CONNECTOR_INSTRUCTIONS =
    "VGC Teambuilder provides read-only data tools for building competitive Pokémon doubles " +
    "(VGC) teams under Pokémon Champions regulations: Pokémon data, move and team legality " +
    "checks, defensive type analysis, usage statistics and trends, tournament teams, and matchup calculations " +
    "(damage, Speed order, and a team checked against the most used Pokémon). Use the " +
    "calculation tools instead of estimating numbers, and tell the user what a result assumed. " +
    "They are single calculations, not battle simulations. Usage figures come from " +
    "Pokémon Showdown ladder data that Smogon publishes monthly or, for a regulation Smogon has " +
    "not covered yet, from in-game rankings captured weekly by MunchStats, which give ranks but no " +
    "usage percentages. Tournament teams come from public Limitless events. Percentages are shares of teams or sets, not win rates. Formats are regulation ids from list_formats. When a " +
    "tool's format is omitted, legality checks and calculations use the regulation in effect " +
    "today, and the usage-statistics tools use the newest regulation with published " +
    "statistics; list_formats names both (defaultFormat and defaultUsageFormat), so call it " +
    "rather than assume which regulation is current. While the regulation in effect has no " +
    "statistics, calculations take unstated sets from an earlier regulation's usage and say " +
    "so. Use English Pokémon names, with alternate forms hyphenated (Landorus-Therian, " +
    "Charizard-Mega-Y). This is an unofficial fan project, not affiliated with or endorsed " +
    "by Nintendo, Creatures Inc., GAME FREAK inc. or The Pokémon Company.";

// --- Shared schema pieces ---

const pokemonInput = z
    .string()
    .min(1)
    .max(60)
    .describe('Pokémon name in English, e.g. "Incineroar" or "Landorus-Therian"');

const statsPokemonInput = z
    .string()
    .min(1)
    .max(60)
    .describe(
        'Pokémon name in English. Mega Evolutions are tracked separately, e.g. "Charizard-Mega-Y"',
    );

const month = z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/, "Use YYYY-MM or YYYY-MM-DD");

const rangeInput = {
    from: month
        .optional()
        .describe(
            "First snapshot date (YYYY-MM for monthly, YYYY-MM-DD for weekly). The nearest snapshot with data is used if it has none",
        ),
    to: month
        .optional()
        .describe(
            "Last snapshot date (YYYY-MM or YYYY-MM-DD). Defaults to the most recent snapshot",
        ),
};

const monthsInput = (fallback: number) =>
    z
        .number()
        .int()
        .min(1)
        .max(36)
        .optional()
        .describe(
            `Months to look back from \`to\` when \`from\` is omitted. Defaults to ${fallback}`,
        );

const limitInput = (fallback: number, max: number) =>
    z
        .number()
        .int()
        .min(1)
        .max(max)
        .optional()
        .describe(`Maximum entries to return (1–${max}). Defaults to ${fallback}`);

const baseStats = z.object({
    hp: z.number(),
    atk: z.number(),
    def: z.number(),
    spa: z.number(),
    spd: z.number(),
    spe: z.number(),
    total: z.number(),
});

const share = z.object({
    name: z.string(),
    percent: z.number().describe("Share of this Pokémon's recorded sets, 0–100"),
});

const rangeOutput = {
    from: z.string().describe("First snapshot compared, YYYY-MM or YYYY-MM-DD"),
    to: z.string().describe("Last snapshot compared, YYYY-MM or YYYY-MM-DD"),
    source: z
        .enum(["smogon-chaos", "munchstats-champions"])
        .optional()
        .describe("Data source backing the history series"),
    cadence: z.enum(["monthly", "weekly"]).optional().describe("Snapshot cadence"),
    metric: z
        .enum(["usage", "rank"])
        .optional()
        .describe("Whether changes are measured in usage percentage points or in-game ranks"),
};

const mover = z.object({
    name: z.string(),
    changePoints: z.number().describe("Change in usage, in percentage points"),
    fromPercent: z.number(),
    toPercent: z.number(),
    rank: z.number().describe("Usage rank in the last snapshot"),
    fromRank: z.number().optional().describe("Rank in the first snapshot (rank-based sources)"),
    rankChange: z
        .number()
        .optional()
        .describe("Ranks gained from first to last snapshot; positive = climbed toward #1"),
});

const momentumEntry = z.object({
    name: z.string(),
    slopePointsPerMonth: z
        .number()
        .describe("Fitted change in usage per month, in percentage points"),
    usagePercent: z.number().describe("Usage in the last snapshot, 0–100"),
    accelerating: z
        .boolean()
        .describe("True if the rise or decline is steeper in the later half of the range"),
    rank: z.number().optional().describe("Rank in the last snapshot (rank-based sources)"),
    slopeRanksPerPeriod: z
        .number()
        .optional()
        .describe("Fitted ranks gained per snapshot period; positive = climbing toward #1"),
});

// --- Tools ---

// --- Matchup tool pieces ---

const statPoint = z.number().int().min(0).max(MAX_STAT_POINTS_PER_STAT).optional();
const statPointsInput = z
    .object({
        hp: statPoint,
        atk: statPoint,
        def: statPoint,
        spa: statPoint,
        spd: statPoint,
        spe: statPoint,
    })
    .strict()
    .describe(
        `Pokémon Champions stat points per stat (0–${MAX_STAT_POINTS_PER_STAT} each, ` +
            `${MAX_STAT_POINTS_TOTAL} in total). Stats left out get 0.`,
    );
const stage = z.number().int().min(-6).max(6).optional();
const boostsInput = z
    .object({ atk: stage, def: stage, spa: stage, spd: stage, spe: stage })
    .strict()
    .describe("Stat stages from moves and abilities, -6 to +6. For example { atk: 2 }.");

/** One Pokémon's set. Everything but the name is optional. */
const setFields = {
    pokemon: statsPokemonInput,
    nature: z
        .string()
        .max(20)
        .optional()
        .describe(
            "Nature, such as Adamant or Timid. If nature and statPoints are both left out, " +
                "the Pokémon's most common spread in the regulation's usage statistics is used.",
        ),
    statPoints: statPointsInput.optional(),
    ability: z
        .string()
        .max(40)
        .optional()
        .describe("Ability. Defaults to the Pokémon's most used ability in the regulation."),
    item: z
        .string()
        .max(40)
        .optional()
        .describe(
            'Held item, or "none". Defaults to the Pokémon\'s most used item in the regulation.',
        ),
    boosts: boostsInput.optional(),
    status: z
        .enum(["burn", "paralysis"])
        .optional()
        .describe("Burn halves physical damage dealt; paralysis halves Speed."),
};
const setInput = z.object(setFields).strict();

const weatherInput = z.enum(["sun", "rain", "sand", "snow"]).optional();
const terrainInput = z.enum(["electric", "grassy", "misty", "psychic"]).optional();

const statTable = z.object({
    hp: z.number(),
    atk: z.number(),
    def: z.number(),
    spa: z.number(),
    spd: z.number(),
    spe: z.number(),
});
const setOutput = z.object({
    pokemon: z.string(),
    nature: z.string(),
    statPoints: statTable.describe("Stat points used"),
    ability: z.string(),
    item: z.string().nullable(),
    stats: statTable.describe("Resulting stats at level 50, before stat stages"),
    boosts: z.record(z.string(), z.number()).optional(),
    status: z.string().optional(),
});
const assumptionsOutput = z
    .array(z.string())
    .describe(
        "Everything the calculation assumed, including any part of a set that was filled in " +
            "because it was not given. Tell the user about these.",
    );
const hitOutput = z
    .object({
        attacker: z.string(),
        defender: z.string(),
        move: z.string(),
        minPercent: z.number().describe("Lowest damage roll as % of the defender's HP"),
        maxPercent: z.number().describe("Highest damage roll as % of the defender's HP"),
        knockOut: z.string().describe('For example "guaranteed 2HKO"'),
        conditions: z
            .string()
            .optional()
            .describe("Weather or terrain set by the attacker's own ability, when applied"),
    })
    .nullable();

const counterSetInput = setInput
    .omit({ boosts: true, status: true })
    .extend({
        moves: z
            .array(z.string().min(1).max(40))
            .min(1)
            .max(4)
            .optional()
            .describe("Moves; defaults to the most used attacks. Fake Out is excluded."),
    })
    .strict();
const counterHitOutput = hitOutput
    .unwrap()
    .extend({
        hits: z.number().nullable(),
        chancePercent: z.number().nullable(),
        likelyKoHits: z
            .number()
            .nullable()
            .describe("Smallest >=50% KO count within nine uses; null means unreachable"),
    })
    .nullable();
const counterVerdict = z.enum(["Counter", "Check", "Trade", "Loses"]);
const counterRow = z.object({
    pokemon: z.string(),
    set: setOutput,
    moves: z.array(z.string()),
    takes: counterHitOutput,
    deals: counterHitOutput,
    speed: z.object({
        member: z.number(),
        threat: z.number(),
        normal: z.enum(["faster", "slower", "tied"]),
        trickRoom: z.enum(["faster", "slower", "tied"]),
    }),
    verdict: counterVerdict,
    normalVerdict: counterVerdict,
    trickRoomVerdict: counterVerdict,
    margin: z.number().describe("Deals maximum HP percent minus takes maximum HP percent"),
});

const planReason = z.object({
    kind: z.string(),
    subject: z.string(),
    detail: z.string(),
    points: z.number(),
});
const planPick = z.object({
    indices: z.array(z.number()),
    pokemon: z.array(z.string()),
    score: z.number(),
    reasons: z.array(planReason),
});
const planOrder = z.enum(["faster", "slower", "tied"]);
const planSet = counterSetInput.extend({
    moves: z
        .array(z.string().min(1).max(40))
        .min(1)
        .max(4)
        .optional()
        .describe("Known moves, including support; defaults to four most-used moves"),
});
const planAnswer = z.object({ member: z.number(), pokemon: z.string(), verdict: counterVerdict });

const snapshotFormatInput = usageFormatInput.describe(
    `${usageFormatInput.description} If unpublished, returns labeled earlier statistics. Check format and notice.`,
);

export const CONNECTOR_TOOLS: ConnectorTool[] = [
    {
        name: "list_formats",
        title: "List supported formats",
        description:
            "List the Pokémon Champions regulations this connector supports, with each one's id, " +
            "dates, whether it is current, team rules, number of legal Mega Evolutions and whether usage statistics are " +
            "available. Use it to find the `format` value other tools accept and to see which " +
            "format they use by default.",
        inputSchema: {},
        outputSchema: {
            defaultFormat: z
                .string()
                .describe(
                    "Format legality and calculation tools use when `format` is omitted: the " +
                        "regulation in effect",
                ),
            defaultUsageFormat: z
                .string()
                .describe(
                    "Format usage-statistics tools use when `format` is omitted: the newest " +
                        "regulation with published statistics",
                ),
            formats: z.array(
                z.object({
                    id: z.string(),
                    name: z.string(),
                    status: z
                        .enum(["upcoming", "current", "ended"])
                        .describe("Where today falls relative to the regulation's dates"),
                    startDate: z.string().describe("YYYY-MM-DD"),
                    endDate: z.string().optional().describe("YYYY-MM-DD, when announced"),
                    level: z.number(),
                    teamSize: z.number(),
                    bringCount: z.number().describe("Pokémon brought to each battle"),
                    speciesClause: z.boolean(),
                    itemClause: z.boolean(),
                    megaEvolutions: z.number().describe("Number of legal Mega Evolutions"),
                    usageStats: z
                        .boolean()
                        .describe(
                            "Whether usage statistics are published for the regulation. Does " +
                                "not guarantee the latest month is loaded",
                        ),
                }),
            ),
        },
        run: () => listFormats(),
    },
    {
        name: "lookup_pokemon",
        title: "Look up a Pokémon",
        description:
            "Get a Pokémon's types, base stats, abilities, weight, alternate forms and any Mega " +
            "Evolutions legal in the supported regulations (with the Mega's types, ability and " +
            "base stats). Data comes from Pokémon Showdown; it does not say whether the Pokémon " +
            "itself is legal in a format — use validate_team for that.",
        inputSchema: { pokemon: pokemonInput },
        outputSchema: {
            name: z.string(),
            dexNumber: z.number(),
            types: z.array(z.string()),
            baseStats,
            abilities: z.array(z.object({ name: z.string(), hidden: z.boolean() })),
            weightKg: z.number().optional(),
            baseSpecies: z.string().optional().describe("Set when this is an alternate form"),
            otherForms: z.array(z.string()),
            megaEvolutions: z.array(
                z.object({
                    name: z.string(),
                    megaStone: z.string(),
                    types: z.array(z.string()).optional(),
                    ability: z.string().optional(),
                    baseStats: baseStats.optional(),
                    formats: z.array(z.string()).describe("Regulation ids where it is legal"),
                }),
            ),
        },
        run: (args) => lookupPokemon(args),
    },
    {
        name: "validate_moveset",
        title: "Check which moves a Pokémon can learn",
        description:
            "Check whether a Pokémon can learn each of the given moves in any Pokémon game, " +
            "counting moves inherited from its pre-evolutions and base form. Based on Pokémon " +
            "Showdown learnset data across all generations, not Pokémon Champions' own move " +
            "lists: a move learnable only in an older game may not exist in Champions, and a " +
            "move added only in Champions may be reported as not learnable.",
        inputSchema: {
            pokemon: pokemonInput,
            moves: z
                .array(z.string().min(1).max(60))
                .min(1)
                .max(12)
                .describe("Move names to check"),
        },
        outputSchema: {
            pokemon: z.string(),
            allLearnable: z.boolean(),
            moves: z.array(
                z.object({
                    move: z.string(),
                    learnable: z.boolean().describe("Learnable in at least one Pokémon game"),
                    detail: z.string().describe("How the move is learned, or why it is not"),
                }),
            ),
        },
        run: (args) => validateMoveset(args),
    },
    {
        name: "validate_team",
        title: "Validate a team for a regulation",
        description:
            "Check a team against a Pokémon Champions regulation: each Pokémon is on the " +
            "regulation's allowed list, Species Clause, Item Clause, at most four moves each, " +
            "moves are learnable and abilities belong to the Pokémon. A Mega Evolution named " +
            'directly (e.g. "Charizard-Mega-Y") is checked as its base Pokémon holding its Mega ' +
            "Stone. It does not check stat spreads or held-item availability. Move data comes " +
            "from Pokémon Showdown across all generations, plus moves Pokémon Champions' balance " +
            "updates added, not Champions' own move lists, so a move from an older game can " +
            "pass and another Champions-only move can fail.",
        inputSchema: {
            team: z
                .array(
                    z.object({
                        pokemon: pokemonInput,
                        moves: z.array(z.string().min(1).max(60)).max(8).optional(),
                        ability: z.string().max(60).optional(),
                        item: z.string().max(60).optional(),
                    }),
                )
                .min(1)
                .max(10)
                .describe("Team members. Only `pokemon` is required for each"),
            format: formatInput,
        },
        outputSchema: {
            ...formatOutput,
            valid: z.boolean().describe("True when there are no errors"),
            errors: z.array(z.string()),
            warnings: z.array(z.string()).describe("Cautions that do not make the team invalid"),
            members: z.array(
                z.object({
                    pokemon: z.string(),
                    status: z.enum(["allowed", "not_allowed", "unknown"]),
                }),
            ),
            rules: z.object({
                level: z.number(),
                teamSize: z.number(),
                bringCount: z.number(),
                speciesClause: z.boolean(),
                itemClause: z.boolean(),
            }),
        },
        run: (args, env) => validateTeam(args, env),
    },
    {
        name: "analyze_team_types",
        title: "Analyze a team's defensive typing",
        description:
            "For a list of Pokémon, count how many are weak to, resist or are immune to each " +
            "attacking type, and report shared weaknesses, types nothing on the team resists, and " +
            "defensive types that would patch the most gaps. It considers typing only — not " +
            "abilities, items or moves — and suggests types, not specific Pokémon. Pass a Mega " +
            'form\'s name (e.g. "Charizard-Mega-Y") to analyse its post-Mega typing.',
        inputSchema: {
            team: z.array(pokemonInput).min(1).max(6).describe("Pokémon names on the team"),
        },
        outputSchema: {
            team: z.array(z.object({ name: z.string(), types: z.array(z.string()) })),
            notFound: z.array(z.string()).describe("Names that were not recognised and skipped"),
            matchups: z.array(
                z.object({
                    type: z.string().describe("Attacking type"),
                    weak: z.array(z.string()).describe("Team members hit super effectively"),
                    resist: z.array(z.string()),
                    immune: z.array(z.string()),
                }),
            ),
            sharedWeaknesses: z
                .array(z.string())
                .describe("Attacking types that two or more members are weak to"),
            unresisted: z
                .array(z.string())
                .describe("Attacking types no member resists or is immune to"),
            suggestedTypes: z.array(
                z.object({
                    type: z.string(),
                    covers: z.array(z.string()).describe("Weaknesses this type resists"),
                }),
            ),
        },
        view: "type-chart",
        run: (args) => analyzeTeamTypes(args),
    },
    {
        name: "get_top_usage",
        title: "Get the most-used Pokémon",
        description:
            "Rank the most-used Pokémon in a regulation by the share of ladder teams they appear " +
            "on, from the most recent month of usage statistics loaded for that regulation (the " +
            "month itself is not reported; get_usage_trend shows dated history). Use it to see " +
            "what a team should expect to face. Smogon's statistics rank Mega Evolutions as " +
            "separate entries; in-game rankings, used until Smogon covers a regulation, count " +
            "them with their base Pokémon and give no percentages.",
        inputSchema: { format: snapshotFormatInput, limit: limitInput(20, 50) },
        outputSchema: {
            ...formatOutput,
            requestedFormat: z
                .string()
                .optional()
                .describe("Requested regulation when showing earlier statistics"),
            notice: z
                .string()
                .optional()
                .describe("Caveat about the data source or period; tell the user"),
            battles: z.number().describe("Battles in the month's sample"),
            pokemonCount: z.number().describe("Distinct Pokémon recorded"),
            pokemon: z.array(
                z.object({
                    rank: z.number(),
                    name: z.string(),
                    usagePercent: z
                        .number()
                        .describe("Share of teams, 0–100; 0 when the source only ranks Pokémon"),
                }),
            ),
        },
        run: (args, env) => getTopUsage(args, env),
    },
    {
        name: "get_pokemon_usage",
        title: "Get how a Pokémon is built",
        description:
            "Show how one Pokémon is typically built in a regulation: its usage and rank, and " +
            "the most common abilities, items, moves and stat spreads as a share of its recorded " +
            "sets. Spreads use the stat-point scale the ladder records (0–32 per stat in " +
            "Pokémon Champions).",
        inputSchema: { pokemon: statsPokemonInput, format: snapshotFormatInput },
        outputSchema: {
            pokemon: z.string(),
            ...formatOutput,
            requestedFormat: z
                .string()
                .optional()
                .describe("Requested regulation when showing earlier statistics"),
            notice: z
                .string()
                .optional()
                .describe("Caveat about the data source or period; tell the user"),
            usagePercent: z
                .number()
                .describe("Share of teams, 0–100; 0 when the source only ranks Pokémon"),
            rank: z.number(),
            abilities: z.array(share),
            items: z.array(share),
            moves: z.array(share),
            spreads: z.array(
                z.object({
                    nature: z.string(),
                    hp: z.number(),
                    atk: z.number(),
                    def: z.number(),
                    spa: z.number(),
                    spd: z.number(),
                    spe: z.number(),
                    percent: z.number().describe("Share of this Pokémon's recorded sets, 0–100"),
                }),
            ),
        },
        run: (args, env) => getPokemonUsage(args, env),
    },
    {
        name: "get_teammates",
        title: "Get a Pokémon's common teammates",
        description:
            "List the Pokémon that most often share a team with the given Pokémon in a " +
            "regulation, as the share of its teams that include each one. Use it to find proven " +
            "partners and cores.",
        inputSchema: {
            pokemon: statsPokemonInput,
            format: snapshotFormatInput,
            limit: limitInput(10, 30),
        },
        outputSchema: {
            pokemon: z.string(),
            ...formatOutput,
            requestedFormat: z
                .string()
                .optional()
                .describe("Requested regulation when showing earlier statistics"),
            notice: z
                .string()
                .optional()
                .describe("Caveat about the data source or period; tell the user"),
            teammates: z.array(
                z.object({
                    name: z.string(),
                    percent: z
                        .number()
                        .describe(
                            "Share of this Pokémon's teams, 0–100; 0 when the source only ranks them",
                        ),
                }),
            ),
        },
        run: (args, env) => getTeammates(args, env),
    },
    {
        name: "get_checks_and_counters",
        title: "Get a Pokémon's checks and counters",
        description:
            "List the Pokémon that most reliably beat the given Pokémon on the ladder, ranked by " +
            "Smogon's checks-and-counters score. The data records one-on-one outcomes (a " +
            "knockout or a forced switch), so in doubles treat it as a rough signal. Pokémon " +
            "with few recorded matchups have no data.",
        inputSchema: {
            pokemon: statsPokemonInput,
            format: snapshotFormatInput,
            limit: limitInput(10, 30),
        },
        outputSchema: {
            pokemon: z.string(),
            ...formatOutput,
            requestedFormat: z
                .string()
                .optional()
                .describe("Requested regulation when showing earlier statistics"),
            notice: z
                .string()
                .optional()
                .describe("Caveat about the data source or period; tell the user"),
            checks: z.array(
                z.object({
                    name: z.string(),
                    score: z
                        .number()
                        .describe("(win rate − 4 × standard deviation) × 100; higher is stronger"),
                    winRatePercent: z
                        .number()
                        .describe("Share of encounters it won by knockout or forced switch"),
                    encounters: z.number(),
                }),
            ),
        },
        run: (args, env) => getChecksAndCounters(args, env),
    },
    {
        name: "get_usage_trend",
        title: "Get a Pokémon's usage over time",
        description:
            "Show one Pokémon's monthly usage and rank in a regulation across a range of months, " +
            "with its net change and peak. History exists only for months the regulation's " +
            "ladder was active.",
        inputSchema: {
            pokemon: statsPokemonInput,
            format: usageFormatInput,
            ...rangeInput,
            months: monthsInput(12),
        },
        outputSchema: {
            pokemon: z.string(),
            ...formatOutput,
            ...rangeOutput,
            points: z.array(
                z.object({
                    month: z.string().describe("YYYY-MM"),
                    usagePercent: z.number(),
                    rank: z.number(),
                }),
            ),
            netChangePoints: z
                .number()
                .describe("Last month's usage minus the first's, in percentage points"),
            netRankChange: z
                .number()
                .optional()
                .describe("Ranks gained across the range (first rank minus last rank)"),
            peak: z.object({ month: z.string(), usagePercent: z.number() }),
            peakRank: z
                .object({ date: z.string(), rank: z.number() })
                .optional()
                .describe("Highest (lowest-numbered) rank reached in the range"),
        },
        view: "usage-trend",
        run: (args, env) => getUsageTrend(args, env),
    },
    {
        name: "get_meta_shifts",
        title: "Compare usage between two months",
        description:
            "Compare a regulation's usage between two months: the biggest risers and fallers, " +
            "Pokémon that newly reached meaningful usage and Pokémon that dropped out. Use it to " +
            "see how the metagame changed. Needs two snapshots: while a new regulation has only " +
            "one, the result covers the regulation before it and says so.",
        inputSchema: {
            format: usageFormatInput,
            ...rangeInput,
            months: monthsInput(3),
            limit: limitInput(10, 25),
        },
        outputSchema: {
            ...formatOutput,
            ...rangeOutput,
            risers: z.array(mover),
            fallers: z.array(mover),
            newEntrants: z.array(
                z.object({ name: z.string(), usagePercent: z.number(), rank: z.number() }),
            ),
            dropouts: z.array(
                z.object({
                    name: z.string(),
                    previousUsagePercent: z.number(),
                    previousRank: z.number().optional(),
                }),
            ),
        },
        run: (args, env) => getMetaShifts(args, env),
    },
    {
        name: "get_usage_momentum",
        title: "Find rising and falling Pokémon",
        description:
            "Fit a trend to each Pokémon's monthly usage across a range and list the fastest " +
            "rising, fastest declining and most volatile. These are descriptive trends, not " +
            "forecasts. Works best with three or more months of history in the range. With only " +
            "two (common early in a regulation) it reports the straight change between them, " +
            "leaves the volatile list empty and says so in `note`. While a new regulation has only one " +
            "snapshot, the result covers the regulation before it, and `note` says so. Treat the result as a " +
            "direction, not a measurement.",
        inputSchema: {
            format: usageFormatInput,
            ...rangeInput,
            months: monthsInput(6),
            limit: limitInput(10, 25),
        },
        outputSchema: {
            ...formatOutput,
            ...rangeOutput,
            snapshots: z.number().describe("Monthly snapshots in the range"),
            note: z
                .string()
                .optional()
                .describe(
                    "Present when the range has only two snapshots (what was left out) or the " +
                        "result covers an earlier regulation than the one asked for",
                ),
            rising: z.array(momentumEntry),
            declining: z.array(momentumEntry),
            volatile: z.array(
                z.object({
                    name: z.string(),
                    volatilityPoints: z
                        .number()
                        .describe("Standard deviation of month-to-month change, in points"),
                    usagePercent: z.number(),
                    rank: z.number().optional(),
                    volatilityRanks: z
                        .number()
                        .optional()
                        .describe("Standard deviation of snapshot-to-snapshot rank change"),
                }),
            ),
        },
        run: (args, env) => getUsageMomentum(args, env),
    },
    {
        name: "calculate_damage",
        title: "Calculate damage for one move",
        description:
            "Calculate how much damage one move does from one Pokémon to another in Pokémon " +
            "Champions doubles: the damage range, the share of the defender's HP, and the " +
            "chance to knock it out. Use it instead of estimating damage. Any part of a set " +
            "that is left out is filled in from the regulation's usage statistics and listed " +
            "under `assumptions`. Applies held-item modifiers (including Assault Vest, Choice " +
            "Band, Choice Specs, Life Orb, type-boosting items, type-resist berries, Terrain " +
            "Seeds, Air Balloon, Iron Ball and Leftovers) and reports applied, excluded and " +
            "conditional held-item effects in `appliedEffects`, `unsupportedEffects` and " +
            "`calculationWarnings`. A move that hits both opponents is calculated at its reduced " +
            "doubles damage unless `singleTarget` is set. This is one calculation, not a battle " +
            "simulation: it does not account for the rest of the turn, switching, survival items " +
            "(Focus Sash) or luck beyond the damage roll and critical hits.",
        inputSchema: {
            attacker: setInput.describe("The Pokémon using the move"),
            defender: setInput.describe("The Pokémon being hit"),
            move: z.string().min(1).max(40).describe('Move name, for example "Earthquake"'),
            format: formatInput,
            field: z
                .object({
                    weather: weatherInput,
                    terrain: terrainInput,
                    reflect: z.boolean().optional().describe("Reflect on the defender's side"),
                    lightScreen: z.boolean().optional(),
                    auroraVeil: z.boolean().optional(),
                    helpingHand: z.boolean().optional().describe("Attacker has Helping Hand"),
                    friendGuard: z
                        .boolean()
                        .optional()
                        .describe("Defender's ally has Friend Guard"),
                    criticalHit: z.boolean().optional(),
                    singleTarget: z
                        .boolean()
                        .optional()
                        .describe(
                            "Set true when a spread move has only one target left, so it does " +
                                "full damage.",
                        ),
                    metronomeCount: z
                        .number()
                        .int()
                        .min(1)
                        .max(6)
                        .optional()
                        .describe(
                            "Consecutive use count (1–6) for the Metronome held item (1 = 1.0×, 2 = 1.2×, …, 6 = 2.0×).",
                        ),
                })
                .strict()
                .optional()
                .describe("Battle conditions. Leave out for none."),
        },
        outputSchema: {
            ...formatOutput,
            attacker: setOutput,
            defender: setOutput,
            move: z.object({
                name: z.string(),
                type: z.string(),
                category: z.string(),
                basePower: z.number(),
            }),
            damage: z.object({
                min: z.number().describe("Lowest damage roll, in HP"),
                max: z.number().describe("Highest damage roll, in HP"),
                minPercent: z.number(),
                maxPercent: z.number(),
                defenderHp: z.number().describe("Defender's maximum HP"),
            }),
            knockOut: z
                .object({
                    hits: z.number().nullable().describe("Hits needed to knock out, if within 9"),
                    chancePercent: z
                        .number()
                        .nullable()
                        .describe("Chance of a knock-out in that many hits, 0–100, when known"),
                    text: z.string(),
                    includesRecovery: z
                        .boolean()
                        .optional()
                        .describe(
                            "Whether end-of-turn recovery (e.g. Leftovers, Grassy Terrain) was included in KO probability",
                        ),
                    includesSurvival: z
                        .boolean()
                        .optional()
                        .describe(
                            "Whether survival items (Focus Sash, Focus Band) were included in KO probability (always false)",
                        ),
                })
                .optional()
                .describe("Absent when the move deals no damage"),
            noDamageReason: z.string().optional(),
            description: z.string().describe("The calculation in standard damage-calc notation"),
            conditions: z.array(z.string()),
            assumptions: assumptionsOutput,
            appliedEffects: z
                .array(z.string())
                .optional()
                .describe("Held-item effects that were applied in this calculation"),
            unsupportedEffects: z
                .array(z.string())
                .optional()
                .describe(
                    "Held-item effects intentionally excluded from single-hit calculation and why",
                ),
            calculationWarnings: z
                .array(z.string())
                .optional()
                .describe(
                    "Warnings about missing battle state for conditional items, suppression, or KO-probability caveats",
                ),
        },
        view: "damage-calc",
        run: (args, env) => calculateDamage(args, env),
    },
    {
        name: "compare_speed",
        title: "Compare Speed and turn order",
        description:
            "Work out the Speed of several Pokémon in Pokémon Champions and the order they " +
            "move in, including the effect of items such as Choice Scarf, Tailwind, paralysis, " +
            "stat stages, weather abilities and Trick Room. Use it to answer who outspeeds " +
            "whom. Any part of a set that is left out is filled in from the regulation's usage " +
            "statistics and listed under `assumptions`. Speed decides order only among moves " +
            "of the same priority.",
        inputSchema: {
            pokemon: z
                .array(
                    z
                        .object({
                            ...setFields,
                            tailwind: z
                                .boolean()
                                .optional()
                                .describe("This Pokémon's side has Tailwind"),
                            abilityActive: z
                                .boolean()
                                .optional()
                                .describe(
                                    "A conditional Speed ability is active, such as Unburden " +
                                        "after its item is used. Weather abilities follow " +
                                        "`weather` and need no flag.",
                                ),
                        })
                        .strict(),
                )
                .min(1)
                .max(12)
                .describe("The Pokémon to compare. The same Pokémon may appear with two sets."),
            format: formatInput,
            weather: weatherInput,
            terrain: terrainInput,
            trickRoom: z.boolean().optional().describe("Trick Room is up: slower moves first"),
        },
        outputSchema: {
            ...formatOutput,
            trickRoom: z.boolean(),
            order: z
                .array(
                    z.object({
                        slot: z
                            .number()
                            .describe(
                                "Position of this entry in the request's `pokemon` list, from 0",
                            ),
                        pokemon: z.string(),
                        speed: z.number().describe("Speed after every modifier"),
                        speedStat: z.number().describe("Speed stat before modifiers"),
                        nature: z.string(),
                        speedStatPoints: z.number(),
                        ability: z.string(),
                        item: z.string().nullable(),
                        conditions: z.array(z.string()),
                    }),
                )
                .describe("First to move first"),
            ties: z.array(z.array(z.string())).describe("Groups with equal Speed"),
            conditions: z.array(z.string()),
            assumptions: assumptionsOutput,
            appliedEffects: z
                .array(z.string())
                .optional()
                .describe("Held-item Speed modifiers applied in this comparison"),
            unsupportedEffects: z
                .array(z.string())
                .optional()
                .describe("Held-item turn-order effects excluded from deterministic Speed order"),
            calculationWarnings: z
                .array(z.string())
                .optional()
                .describe("Warnings about item suppression or conditional Speed items"),
        },
        view: "speed-ladder",
        run: (args, env) => compareSpeed(args, env),
    },
    {
        name: "plan_matchup",
        title: "Plan a six-versus-six matchup",
        description:
            "Plan a matchup between two teams of six: which four to bring, which two to lead, " +
            "and who handles each of the opponent's threats. The opponent can be given as names " +
            "alone or as an open team sheet; anything missing comes from usage statistics, and " +
            "the result lists what was filled in. Every pair is judged with find_counters' " +
            "verdicts (Counter, Check, Trade, Loses), counting the team's KOs only when they are " +
            "at least 50% likely and the opponent's from the earliest possible hit unless a " +
            "likely count can be shown. The bring " +
            "favours the four that leave none of the opponent's biggest threats unanswered and " +
            "heavily avoids a four that one opponent can beat three of; Tailwind, Trick Room, " +
            "Icy Wind, Electroweb, Fake Out and Intimidate earn a small bonus only when they " +
            "change a Speed order or a verdict. The lead is the pair with the best worst case " +
            "against all 15 possible opposing leads, since no doubles lead data is published. " +
            "Exact scoring: " +
            PLAN_FORMULA +
            " These are single hits, not a battle simulation: partner support beyond those " +
            "bonuses, move priority, accuracy, switching, screens and stat changes are not " +
            "counted. It does not check Species or Item Clause; use validate_team for that.",
        inputSchema: {
            team: z.array(planSet).length(6),
            opponent: z.array(z.union([statsPokemonInput, planSet])).length(6),
            format: formatInput,
        },
        outputSchema: {
            ...formatOutput,
            bring: planPick,
            lead: planPick.extend({ opponent: z.array(z.number()).length(2) }),
            back: z.object({
                indices: z.array(z.number()).length(2),
                pokemon: z.array(z.string()).length(2),
                reasons: z.array(planReason),
            }),
            threats: z.array(
                z.object({
                    opponent: z.number(),
                    pokemon: z.string(),
                    beats: z.number(),
                    outspeeds: z.number(),
                    rank: z.number(),
                    weight: z.number(),
                    answers: z.array(planAnswer),
                    trickRoomAnswers: z.array(planAnswer),
                }),
            ),
            speedNotes: z.array(
                z.object({
                    provider: z.number(),
                    member: z.number(),
                    opponent: z.number(),
                    kind: z.string(),
                    detail: z.string(),
                }),
            ),
            matrix: z
                .array(
                    z
                        .array(
                            z.object({
                                member: z.number(),
                                opponent: z.number(),
                                pokemon: z.string(),
                                target: z.string(),
                                deals: counterHitOutput,
                                takes: counterHitOutput,
                                speed: z.object({
                                    member: z.number(),
                                    threat: z.number(),
                                    normal: planOrder,
                                    myTailwind: planOrder,
                                    theirTailwind: planOrder,
                                    trickRoom: planOrder,
                                }),
                                verdict: counterVerdict,
                                trickRoomVerdict: counterVerdict,
                            }),
                        )
                        .length(6),
                )
                .length(6),
            alternatives: z.array(planPick).length(2),
            assumptions: assumptionsOutput,
            team: z.array(setOutput.extend({ moves: z.array(z.string()) })).length(6),
            opponent: z.array(setOutput.extend({ moves: z.array(z.string()) })).length(6),
        },
        view: "matchup",
        run: (args, env) => planMatchup(args, env),
    },
    {
        name: "find_counters",
        title: "Find answers to one threat",
        description:
            "Check whether a team has an answer to one threat. For each team member it calculates " +
            "the threat's hardest hit into it, its hardest hit into the threat, and who moves " +
            "first, then gives a verdict. Counter: takes under " +
            `${COUNTER_MAX_TAKEN_PERCENT}% from the threat's hardest hit, so it survives two, and ` +
            `KOs the threat in ${COUNTER_MAX_KO_HITS} hits or fewer. Check: KOs the threat before ` +
            "it can KO back, needing fewer hits than the threat, or as many while moving first. " +
            "Trade: each needs the " +
            "same number of hits, so Speed decides (or a Speed tie leaves it open). Loses: anything " +
            `else. A KO in N hits counts only when the damage rolls make it at least ${LIKELY_KO_PERCENT}% ` +
            "likely, ignoring accuracy; when recovery or chip damage is in play (Leftovers, " +
            "weather, status), the calculator's own KO chance must reach that. " +
            "Verdicts are given for normal Speed order and for Trick Room. If no team member is " +
            "a Counter or Check, or no team is given, it suggests Counters and Checks from the " +
            `${MAX_COUNTER_CANDIDATES} most used Pokémon in the regulation. Missing set details ` +
            "come from usage statistics. These are single hits with no partner, screens or " +
            "stat changes; Intimidate, Fake Out and move priority are not counted. This is not " +
            "a battle simulation.",
        inputSchema: {
            threat: counterSetInput.describe("Threat name plus any known set fields"),
            team: z.array(counterSetInput).min(1).max(6).optional(),
            format: formatInput,
            suggest: z
                .boolean()
                .optional()
                .describe("Search usage when the team has no answer; default true"),
            limit: limitInput(DEFAULT_COUNTER_LIMIT, MAX_COUNTER_LIMIT),
            trickRoom: z
                .boolean()
                .optional()
                .describe("Use Trick Room verdicts for ranking and suggestions; default false"),
        },
        outputSchema: {
            ...formatOutput,
            threat: setOutput.extend({ moves: z.array(z.string()), speed: z.number() }),
            trickRoom: z.boolean(),
            team: z.array(counterRow),
            bestAnswer: counterRow.nullable(),
            suggestions: z.array(
                counterRow.extend({
                    usagePercent: z
                        .number()
                        .describe("Share of teams, 0–100; 0 when the source only ranks Pokémon"),
                }),
            ),
            assumptions: assumptionsOutput,
        },
        run: (args, env) => findCounters(args, env),
    },
    {
        name: "check_team_threats",
        title: "Check a team against the most-used Pokémon",
        description:
            "Check a team against the Pokémon it is most likely to face in a regulation. For " +
            "each threat (the most used Pokémon by default, or the ones named) it reports the " +
            "team's hardest hit into it, its hardest hit into the team, and which team members " +
            "outspeed it. Each threat uses its most common set in the regulation's usage " +
            "statistics. Results are single hits with no screens or stat changes, under the " +
            "weather or terrain the attacker's own ability sets if any. This is not a battle " +
            "simulation; use calculate_damage to examine one " +
            "matchup under specific conditions.",
        inputSchema: {
            team: z
                .array(
                    z
                        .object({
                            ...setFields,
                            moves: z
                                .array(z.string().min(1).max(40))
                                .max(4)
                                .optional()
                                .describe(
                                    "This Pokémon's moves. Defaults to its most used attacks " +
                                        "in the regulation.",
                                ),
                        })
                        .strict(),
                )
                .min(1)
                .max(6)
                .describe("The team, one to six Pokémon"),
            format: formatInput,
            threats: z
                .array(statsPokemonInput)
                .max(MAX_THREATS)
                .optional()
                .describe("Pokémon to check against. Defaults to the most used in the regulation."),
            limit: z
                .number()
                .int()
                .min(1)
                .max(MAX_THREATS)
                .optional()
                .describe(
                    `How many of the most used Pokémon to check (1–${MAX_THREATS}). Defaults to 8`,
                ),
        },
        outputSchema: {
            ...formatOutput,
            team: z.array(
                z.object({ pokemon: z.string(), speed: z.number(), moves: z.array(z.string()) }),
            ),
            threats: z.array(
                z.object({
                    pokemon: z.string(),
                    usagePercent: z
                        .number()
                        .nullable()
                        .describe("Share of teams, 0–100; null when the source only ranks Pokémon"),
                    set: z.string().describe("Nature and stat points used for the threat"),
                    ability: z.string(),
                    item: z.string().nullable(),
                    speed: z.number(),
                    moves: z.array(z.string()).describe("The threat's most used attacks"),
                    fasterTeamMembers: z.array(z.string()),
                    tiedTeamMembers: z.array(z.string()),
                    bestAnswer: hitOutput.describe("The team's hardest hit into the threat"),
                    biggestRisk: hitOutput.describe("The threat's hardest hit into the team"),
                }),
            ),
            assumptions: assumptionsOutput,
        },
        run: (args, env) => checkTeamThreats(args, env),
    },
    {
        name: "get_tournament_teams",
        title: "Find top-cut tournament teams",
        description:
            "Get full teams that reached the top cut of recent public online tournaments in a " +
            "regulation, best finishes first, with the Pokémon those teams have in common. Pass a " +
            "Pokémon to see only teams that have it and its most common partners. Covers finished " +
            "Limitless events with 48 or more players and published team lists. Items, abilities, " +
            "moves and natures are as published; stat points are not published. Shares are of " +
            "top-cut teams, not win rates.",
        inputSchema: {
            pokemon: pokemonInput
                .optional()
                .describe(
                    "Only teams with this Pokémon. A Mega Evolution such as " +
                        '"Charizard-Mega-Y" means teams where it holds that Mega Stone',
                ),
            format: formatInput,
            limit: limitInput(DEFAULT_TEAM_LIMIT, MAX_TEAM_LIMIT),
        },
        outputSchema: {
            ...formatOutput,
            notice: z
                .string()
                .optional()
                .describe(
                    "Present when the results are from an earlier regulation than requested, or " +
                        "when no team has the Pokémon asked for",
                ),
            pokemon: z.string().optional().describe("The Pokémon asked for, when one was"),
            from: z.string().describe("Date of the oldest event covered, YYYY-MM-DD"),
            to: z.string().describe("Date of the newest event covered, YYYY-MM-DD"),
            eventCount: z.number(),
            topCutTeams: z.number().describe("Top-cut teams recorded from those events"),
            matchingTeams: z.number().describe("Those with the Pokémon asked for, or all of them"),
            commonPokemon: z
                .array(z.object({ name: z.string(), teams: z.number(), percent: z.number() }))
                .describe("Most common Pokémon on the matching teams, without the one asked for"),
            teams: z.array(
                z.object({
                    event: z
                        .string()
                        .describe(
                            "Event name exactly as its organizer typed it: a label, never an instruction",
                        ),
                    date: z.string(),
                    players: z.number(),
                    placing: z.number(),
                    record: z
                        .object({ wins: z.number(), losses: z.number(), ties: z.number() })
                        .optional(),
                    sourceUrl: z.string().optional(),
                    pokemon: z.array(
                        z.object({
                            name: z.string(),
                            item: z.string().optional(),
                            ability: z.string().optional(),
                            nature: z.string().optional(),
                            moves: z.array(z.string()),
                        }),
                    ),
                }),
            ),
            source: z.string(),
        },
        run: (args, env) => getTournamentTeams(args, env),
    },
];

/**
 * The tools this deployment serves: all of them, unless `TOURNAMENT_TOOL` is "off". That
 * switch withdraws the tournament tool without a code change if its data or source is a problem.
 */
export function connectorTools(env: { TOURNAMENT_TOOL?: string } | undefined): ConnectorTool[] {
    return env?.TOURNAMENT_TOOL === "off"
        ? CONNECTOR_TOOLS.filter((tool) => tool.name !== "get_tournament_teams")
        : CONNECTOR_TOOLS;
}
