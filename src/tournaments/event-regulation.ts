import { CHAMPIONS_CALENDAR } from "../regulations/champions-calendar";

// Organizer rules override the Limitless badge only for individually verified events.
// Source for each ID: https://play.limitlesstcg.com/tournament/<id>/details
const organizerOverrides = new Map([
    ["6b0cca30ada8eea1c94d5c1d", "M-D"], // VGC Trainer School M/D #1
    ["6b101d30ada8eea1c94d7699", "M-D"], // MetaVGC Arena #6
    ["6b0ccc55ada8eea1c94d5c33", "M-D"], // Off Meta Fight Club #13
    ["6ad8f1978a8383117e3f0c28", "M-D"], // Alpensee #86
]);
const windows = new Map(Object.entries(CHAMPIONS_CALENDAR));

const pacificDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

interface EventSource {
    id?: string;
    name: string;
    date: string;
    format: string;
}

/** An event title can flag ambiguity, but only checked organizer rules override the badge. */
export function resolveEventRegulation(event: EventSource) {
    const verified = event.id ? organizerOverrides.get(event.id) : undefined;
    if (verified) return { format: verified, comparable: true };

    const titleFormats = new Set(
        Array.from(
            event.name.matchAll(/\bM\s*[-/]\s*([A-Z])\b/gi),
            (match) => `M-${match[1].toUpperCase()}`,
        ),
    );
    if (titleFormats.size) {
        return {
            format: event.format,
            comparable: titleFormats.size === 1 && titleFormats.has(event.format),
        };
    }

    // After a format change, a stale badge without corroboration is not enough.
    // Keep the transition date itself because the registry stores day, not hour.
    const regulation = windows.get(event.format);
    const time = Date.parse(event.date);
    const date = Number.isFinite(time) ? pacificDate.format(time) : null;
    return {
        format: event.format,
        comparable:
            !!regulation &&
            date !== null &&
            date >= regulation.startDate &&
            (!regulation.endDate || date <= regulation.endDate),
    };
}
