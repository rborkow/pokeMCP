import { render } from "preact";
import { useMemo } from "preact/hooks";
import "../../shared/base.css";
import { makeRecalculate, makeTellModel } from "../../shared/serverTool.js";
import { useMcpApp } from "../../shared/useMcpApp.js";
import "./damage-calc.css";
import { DamageCalc } from "./DamageCalc.js";
import { type DamageCalcData, isDamageCalcData } from "./types.js";

function App() {
    const state = useMcpApp<DamageCalcData>("VGC Teambuilder damage calculator");
    const app = state.status === "ready" ? state.app : null;
    // Built once per connection: a new function would restart the card's session.
    const host = useMemo(
        () =>
            app && {
                recalculate: makeRecalculate(app, "calculate_damage", isDamageCalcData),
                tellModel: makeTellModel(app),
            },
        [app],
    );

    if (state.status === "ready") {
        if (!isDamageCalcData(state.data)) {
            return <p class="view-status">This result has no damage calculation to show.</p>;
        }
        return (
            <DamageCalc
                data={state.data}
                input={state.input}
                recalculate={host?.recalculate}
                tellModel={host?.tellModel}
            />
        );
    }
    if (state.status === "error") return <p class="view-status">{state.message}</p>;
    return <p class="view-status">Loading the damage calculation…</p>;
}

render(<App />, document.getElementById("root") as HTMLElement);
