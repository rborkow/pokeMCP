/**
 * Official Champions regulation windows (Pacific calendar dates).
 * Kept separate from the full registry so event pages don't load the Pokédex.
 */
export const CHAMPIONS_CALENDAR: Readonly<Record<string, { startDate: string; endDate?: string }>> =
    {
        "M-A": { startDate: "2026-04-08", endDate: "2026-06-17" },
        "M-B": { startDate: "2026-06-17", endDate: "2026-09-08" },
        "M-C": { startDate: "2026-09-08", endDate: "2026-12-01" },
        "M-D": { startDate: "2026-12-01", endDate: "2027-03-02" },
    };
