/** Preview states for the type chart: ?view=type-chart */
import "./type-chart.css";
import { TYPE_CHART_FIXTURE } from "./fixture.js";
import { TypeChart } from "./TypeChart.js";

export function preview(_params: URLSearchParams) {
    return <TypeChart data={TYPE_CHART_FIXTURE} />;
}
