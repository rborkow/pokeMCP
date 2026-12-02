/**
 * Preview states for the matchup view: ?view=matchup, plus &tr=1 for Trick
 * Room and &cell=<member>,<opponent> to select a cell.
 */
import "./matchup.css";
import { MATCHUP_FIXTURE } from "./fixture.js";
import { Matchup } from "./Matchup.js";

export function preview(params: URLSearchParams) {
    const [member, opponent] = (params.get("cell") ?? "").split(",").map(Number);
    const cell =
        Number.isInteger(member) && Number.isInteger(opponent) ? { member, opponent } : null;
    return (
        <Matchup
            data={MATCHUP_FIXTURE}
            initialTrickRoom={params.get("tr") === "1"}
            initialSelected={cell}
        />
    );
}
