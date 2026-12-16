import { generator } from "#lab/pilot/random";

export const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
export const round = (n: number) => Number(n.toFixed(5));

// Resample a whole group, keeping the weights of all its dependent rows.
// For paired effects use one difference per observation, never independent arms.
export function interval(groups: Map<string, number[]>, n = 2000) {
    const units = Array.from(groups.values(), (values) => ({
        count: values.length,
        sum: values.reduce((a, b) => a + b, 0),
    }));
    if (units.length < 2) return null;
    const rng = generator(20261214);
    const samples = Array.from({ length: n }, () => {
        let sum = 0;
        let count = 0;
        for (let i = 0; i < units.length; i++) {
            const unit = units[Math.floor(rng() * units.length)];
            sum += unit.sum;
            count += unit.count;
        }
        return sum / count;
    }).sort((a, b) => a - b);
    return [round(samples[Math.floor(n * 0.025)]), round(samples[Math.ceil(n * 0.975) - 1])];
}

export function group<T>(rows: T[], key: (v: T) => string, value: (v: T) => number) {
    const groups = new Map<string, number[]>();
    for (const row of rows) {
        const k = key(row);
        const list = groups.get(k) ?? [];
        list.push(value(row));
        groups.set(k, list);
    }
    return groups;
}
