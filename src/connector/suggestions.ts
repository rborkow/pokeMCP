import { toID } from "../data-loader.js";

// Bound both the input and edit distance. Only offer names from the supplied
// catalogue. Never silently substitute a different move, item or Pokémon.
export function closestNames(input: string, names: Iterable<string>): string[] {
    const id = toID(input);
    if (id.length < 3 || id.length > 48) return [];
    const limit = id.length >= 6 ? 2 : 1;
    const matches: { name: string; distance: number }[] = [];
    for (const name of names) {
        const key = toID(name);
        if (Math.abs(key.length - id.length) > limit || key === id) continue;
        const row = Array.from({ length: key.length + 1 }, (_, j) => j);
        for (let i = 0; i < id.length; i++) {
            let diagonal = row[0];
            row[0] = i + 1;
            let best = row[0];
            for (let j = 1; j <= key.length; j++) {
                const above = row[j];
                row[j] = Math.min(
                    above + 1,
                    row[j - 1] + 1,
                    diagonal + Number(id[i] !== key[j - 1]),
                );
                diagonal = above;
                best = Math.min(best, row[j]);
            }
            if (best > limit) break;
            if (i === id.length - 1) matches.push({ name, distance: row[key.length] });
        }
    }
    return matches
        .filter((m) => m.distance <= limit)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 3)
        .map((m) => m.name);
}

export function correction(input: string, table: Iterable<{ name: string }>): string {
    const suggestions = closestNames(
        input,
        Array.from(table, (entry) => entry.name),
    );
    return suggestions.length ? ` Did you mean ${suggestions.join(", ")}?` : "";
}
