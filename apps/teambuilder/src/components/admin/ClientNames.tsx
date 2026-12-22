"use client";

import { formatNumber } from "./format";
import { clientLabel } from "./labels";
import { Section } from "./Section";
import type { ClientsData } from "./types";
import type { FetchState } from "./useAdminData";

const SHOWN = 15;

/** The raw names behind the assistant labels, for spotting new clients. */
export function ClientNames({ state }: { state: FetchState<ClientsData> }) {
    const names = state.data?.names ?? [];
    return (
        <Section
            title="What clients call themselves"
            intro="Each connection gives a name. Unfamiliar ones are counted as other clients."
            state={state}
            empty={names.length === 0 && "No connections in this range."}
        >
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                        <tr>
                            <th className="pb-1.5 font-normal">Name</th>
                            <th className="pb-1.5 pl-3 font-normal">User agent</th>
                            <th className="pb-1.5 pl-3 font-normal">Counted as</th>
                            <th className="pb-1.5 pl-3 text-right font-normal">Connections</th>
                        </tr>
                    </thead>
                    <tbody>
                        {names.slice(0, SHOWN).map((row) => (
                            <tr
                                key={`${row.client}|${row.client_name}|${row.user_agent}`}
                                className="border-t border-border"
                            >
                                <td className="py-1.5">{row.client_name || "No name"}</td>
                                <td className="py-1.5 pl-3 text-muted-foreground">
                                    {row.user_agent || "–"}
                                </td>
                                <td className="py-1.5 pl-3 whitespace-nowrap text-muted-foreground">
                                    {clientLabel(row.client)}
                                </td>
                                <td className="py-1.5 pl-3 text-right tabular-nums">
                                    {formatNumber(row.connections)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Section>
    );
}
