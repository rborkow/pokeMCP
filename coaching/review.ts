import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./engine.js";
import { model } from "./scouting.js";

// Produce a portable offline worksheet containing public pool examples only.
// The reviewer can save their judgments without granting storage or network access.
const prefix = join(__dirname, ".cache", "confirm");
const read = (suffix: string) => readFileSync(prefix + suffix, "utf8");
const { summary, rows } = JSON.parse(read(".json"));
if (hash(summary.model) !== hash(model))
    throw Error("Run coach:quality --confirm for this model first");
const sections = (name: string) =>
    read(name)
        .split(/^## Q\d+/m)
        .slice(1);
const cards = sections("-cards.md");
const keys = sections("-key.md");
const cases = rows.map((r: { i: number }, index: number) => {
    const [teams, opening] = cards[index].split("<details><summary>Opening exercise</summary>");
    if (!opening || !keys[index] || r.i !== index) throw Error("Incomplete review packet");
    return {
        id: index + 1,
        teams: teams.trim(),
        opening: opening.replace("</details>", "").trim(),
        key: keys[index].replace(/^ · /, "").trim(),
    };
});
const data = JSON.stringify({ audit: hash({ summary, cases }), cases }).replaceAll("<", "\\u003c");
writeFileSync(
    `${prefix}-review.html`,
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Coach review · Regulation M-D</title>
<style>
body{margin:24px auto;padding:0 18px;max-width:860px;font:16px/1.55 system-ui;color:#173538;background:#f8faf8}
header,nav{display:flex;gap:12px;align-items:center;flex-wrap:wrap}h1{font-size:24px;margin-right:auto}
article{white-space:pre-wrap;font-size:15px;background:white;padding:18px;border:1px solid #d1dfdc;border-radius:12px;margin:18px 0}
button,select,textarea{font:inherit;padding:10px;border-radius:8px;border:1px solid #84a5a1;color:inherit;background:white}button{cursor:pointer}button.primary{background:#075c54;color:white}button:disabled{opacity:.45}
label{display:block;margin:14px 0}textarea{display:block;width:100%;box-sizing:border-box}small{color:#426461}
</style>
<header><h1>Coach review · Regulation M-D</h1><button id="save">Export grades</button></header>
<small>Offline worksheet. Your answers stay in this tab. Export before closing or reloading. Both teams have estimated stat points.</small>
<h2 id="count"></h2>
<article id="teams"></article>
<label>My plan <select id="pick"><option value="">Choose</option><option>A</option><option>B</option><option>Either</option><option>Neither</option></select></label>
<button id="open">Show opposing lead</button>
<section id="exercise" hidden><p id="opening"></p><label>My turn and main risk<textarea id="turn" rows="3"></textarea></label>
<button id="reveal">Lock my answer and show coaching</button></section>
<section id="grade" hidden><article id="key"></article>
<label>Is the advice tactically sound? <select id="sound"><option value="">Choose</option><option>Yes</option><option>Unclear</option><option>No</option></select></label>
<label>Would you use it? <select id="use"><option value="">Choose</option><option>Yes</option><option>With changes</option><option>No</option></select></label>
<label>What is wrong, overstated or missing?<textarea id="notes" rows="3"></textarea></label>
<button class="primary" id="next">Record grade</button></section>
<p id="status" role="status"></p>
<script>
const packet=${data}, grades=[], el=id=>document.getElementById(id), val=id=>el(id).value.trim();
function show(){
 const row=packet.cases[grades.length];
 el("count").textContent=row?"Case "+row.id+" of "+packet.cases.length:"Review complete";
 for(const id of ["exercise","grade"])el(id).hidden=true;
 for(const id of ["turn","notes","sound","use","pick"]){el(id).value="";el(id).disabled=false}
 el("status").textContent=grades.length+" grades recorded. Export any time.";
 el("open").disabled=!row;
 el("teams").textContent=row?row.teams:"Export your grades before closing.";
 if(row){el("opening").textContent=row.opening;el("key").textContent=row.key}
 window.scrollTo(0,0);
}
el("open").onclick=()=>{if(!val("pick"))return el("pick").focus();el("pick").disabled=true;el("exercise").hidden=false;el("turn").focus()};
el("reveal").onclick=()=>{if(!val("turn"))return el("turn").focus();el("turn").disabled=true;el("grade").hidden=false;el("key").scrollIntoView()};
el("next").onclick=()=>{
 for(const id of ["sound","use"])if(!val(id))return el(id).focus();
 grades.push({id:packet.cases[grades.length].id,plan:val("pick"),turn:val("turn"),sound:val("sound"),use:val("use"),notes:val("notes")});show();
};
el("save").onclick=()=>{
 const a=document.createElement("a");
 a.href=URL.createObjectURL(new Blob([JSON.stringify({audit:packet.audit,grades},null,2)],{type:"application/json"}));
 a.download="coach-grades.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
show();
</script></html>`,
);
