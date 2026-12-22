import { useEffect, useState } from "react";

const REFRESH_MS = 60_000;

export interface FetchState<T> {
    /** The last good answer to this request. Kept while refreshing and when a refresh fails. */
    data: T | null;
    loading: boolean;
    error: string | null;
    /** When `data` arrived, epoch milliseconds. */
    updatedAt: number | null;
}

const EMPTY = { data: null, loading: true, error: null, updatedAt: null };

/**
 * Read an admin endpoint, for example "tools?range=7d", and refresh it every
 * minute. A different endpoint starts empty, so one range's numbers never show
 * under another.
 */
export function useAdminData<T>(endpoint: string): FetchState<T> {
    const [state, setState] = useState<FetchState<T> & { endpoint: string }>({
        ...EMPTY,
        endpoint,
    });

    useEffect(() => {
        const controller = new AbortController();

        async function fetchData() {
            setState((prev) =>
                prev.endpoint === endpoint
                    ? { ...prev, loading: true }
                    : { ...EMPTY, endpoint },
            );
            try {
                const response = await fetch(`/api/admin/${endpoint}`, {
                    signal: controller.signal,
                });
                if (!response.ok) {
                    const body = (await response.json().catch(() => ({}))) as { error?: string };
                    throw new Error(body.error || `HTTP ${response.status}`);
                }
                const data = (await response.json()) as T;
                if (controller.signal.aborted) return;
                setState({ endpoint, data, loading: false, error: null, updatedAt: Date.now() });
            } catch (err) {
                if (controller.signal.aborted) return;
                const error = err instanceof Error ? err.message : "Unknown error";
                setState((prev) => ({ ...prev, loading: false, error }));
            }
        }

        fetchData();
        const interval = setInterval(fetchData, REFRESH_MS);
        return () => {
            controller.abort();
            clearInterval(interval);
        };
    }, [endpoint]);

    // The first render after a change still holds the previous endpoint's state.
    return state.endpoint === endpoint ? state : EMPTY;
}
