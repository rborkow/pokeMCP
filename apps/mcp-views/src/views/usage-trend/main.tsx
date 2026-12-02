import { render } from "preact";
import "../../shared/base.css";
import { useMcpApp } from "../../shared/useMcpApp.js";
import "./usage-trend.css";
import { isUsageTrendData, type UsageTrendData } from "./types.js";
import { UsageTrend } from "./UsageTrend.js";

function App() {
    const state = useMcpApp<UsageTrendData>("VGC Teambuilder usage trend");
    if (state.status === "ready") {
        if (isUsageTrendData(state.data)) return <UsageTrend data={state.data} />;
        return <p class="view-status">This result has no usage trend to show.</p>;
    }
    if (state.status === "error") return <p class="view-status">{state.message}</p>;
    return <p class="view-status">Loading the usage trend…</p>;
}

render(<App />, document.getElementById("root") as HTMLElement);
