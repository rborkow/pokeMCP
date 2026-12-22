import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SectionProps {
    title: string;
    intro?: ReactNode;
    /** The request behind it, for the loading, failed and refreshing states. */
    state: { data: unknown; loading: boolean; error: string | null };
    empty?: string | false;
    children: ReactNode;
}

/** A titled part of the dashboard that knows how to load, fail and be empty. */
export function Section({ title, intro, state, empty, children }: SectionProps) {
    let body = children;
    if (!state.data) {
        body = state.error ? (
            <p className="py-6 text-sm text-destructive">Couldn&apos;t load this: {state.error}</p>
        ) : (
            <p className="py-6 text-sm text-muted-foreground">Loading…</p>
        );
    } else if (empty) {
        body = <p className="py-6 text-sm text-muted-foreground">{empty}</p>;
    }
    return (
        <section aria-label={title}>
            <h2 className="text-base font-semibold text-foreground">{title}</h2>
            {intro && <p className="mt-0.5 text-sm text-muted-foreground">{intro}</p>}
            <div
                className={cn(
                    "mt-3 transition-opacity",
                    state.loading && state.data !== null && "opacity-70",
                )}
            >
                {body}
            </div>
        </section>
    );
}
