import { render } from "preact";
import { useMemo } from "preact/hooks";
import "../../shared/base.css";
import { makeRecalculate, makeTellModel } from "../../shared/serverTool.js";
import { useMcpApp } from "../../shared/useMcpApp.js";
import "./speed-ladder.css";
import { SpeedLadder } from "./SpeedLadder.js";
import { isSpeedLadderData, type SpeedLadderData } from "./types.js";

function App() {
    const state = useMcpApp<SpeedLadderData>("VGC Teambuilder Speed ladder");
    const app = state.status === "ready" ? state.app : null;
    const recalculate = useMemo(
        () => (app ? makeRecalculate(app, "compare_speed", isSpeedLadderData) : undefined),
        [app],
    );
    const tellModel = useMemo(() => (app ? makeTellModel(app) : undefined), [app]);

    if (state.status === "ready") {
        if (isSpeedLadderData(state.data)) {
            return (
                <SpeedLadder
                    data={state.data}
                    input={state.input}
                    recalculate={recalculate}
                    tellModel={tellModel}
                />
            );
        }
        return <p class="view-status">This result has no Speed order to show.</p>;
    }
    if (state.status === "error") return <p class="view-status">{state.message}</p>;
    return <p class="view-status">Loading the Speed ladder…</p>;
}

render(<App />, document.getElementById("root") as HTMLElement);
