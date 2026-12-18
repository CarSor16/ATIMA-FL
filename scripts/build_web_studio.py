"""Build the static viewer from an explicit public asset allowlist.

No workspace files, manifests, weights, environment variables or credentials
are read or included. Only a new output directory is accepted.
"""
import argparse
import json
from dataclasses import asdict
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "src/atima_fl/ui/static"
ASSETS = (
    "style.css", "i18n.js", "analysis-core.js", "local-results.js",
    "results.js", "fl-diagnostics.js", "web-folder.js", "web-designer.js", "web-study.js", "recovery-study.js", "research-explorer.js", "web-bootstrap.js", "atima-shield-hd.png",
)
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; "
    "style-src-attr 'unsafe-inline'; img-src 'self' data:; "
    "connect-src 'none'; font-src 'self'; object-src 'none'; "
    "base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'"
)


def replace_once(value, before, after):
    if value.count(before) != 1:
        raise ValueError(f"Shared markup changed: {before[:70]}")
    return value.replace(before, after, 1)


def build(output):
    output = Path(output)
    source = (STATIC / "index.html").read_text(encoding="utf-8")
    start = source.index('<section id="results" class="page">')
    end = source.index('<section id="guide"', start)
    results = source[start:end]
    results = replace_once(results, '<section id="results" class="page">',
                           '<section id="results" class="page active">')
    start = results.index('<details class="result-import"><summary>Workspace results')
    end = results.index('</details>', start) + len('</details>')
    results = results[:start] + results[end:]
    results = replace_once(results, 'Use Studio workspace instead', 'Forget selected files')
    results = replace_once(results, 'Source: Studio workspace.', 'Choose a local folder to begin.')
    results = replace_once(results, 'Re-select the folder to read updated files.',
                           'Re-select the folder to read updated files. No experiment contents are stored in the site.')
    results = replace_once(results, '<div class="result-actions"><label>Choose local results folder',
                           '<div class="result-actions"><button type="button" class="secondary" id="refresh-results">Re-read selected files</button><label>Choose local results folder')
    results = replace_once(results, 'Choose attacks from All_Attacks_By_Task.pdf',
                           'Choose attacks for the optional research focus')
    folder = ('<div id="web-folder-access" class="hidden card"><h3>Optional folder access</h3>'
              '<p>On supported browsers, authorize read-only folder access and refresh from disk. '
              'The saved reference is optional; file contents are never stored.</p>'
              '<div class="result-actions"><button type="button" class="secondary" id="web-folder-open">Open folder</button>'
              '<button type="button" class="secondary" id="web-folder-reconnect">Reconnect remembered folder</button>'
              '<button type="button" class="secondary" id="web-folder-refresh">Refresh authorized folder</button></div>'
              '<label class="chart-check"><input type="checkbox" id="web-folder-remember"> Remember folder reference on this device</label>'
              '<p id="web-folder-status" role="status" aria-live="polite"></p></div>')
    research = '<section id="research-explorer" aria-label="Paired analysis" hidden></section>'
    manual = '<details class="rx-advanced"><summary>Compare individual experiments</summary>'
    results = replace_once(results, '<section id="manual-comparison"',
                           folder + research + manual + '<section id="manual-comparison"')
    results = replace_once(results, '<div class="results-workspace-tools">',
                           '</details><div class="results-workspace-tools">')
    # Avoid claiming that imported metadata has been independently verified.
    results = results.replace('Paired attack vs baseline', 'Metadata-matched attack vs baseline')
    from atima_fl.core.configuration import ExperimentConfig
    from atima_fl.core.registry import Registry
    from atima_fl.studio.web_plan import LOCAL_FIELDS

    defaults = {k: v for k, v in asdict(ExperimentConfig()).items() if k not in LOCAL_FIELDS}
    catalog = json.dumps({"defaults": defaults, "catalog": Registry().catalog()}, ensure_ascii=True, allow_nan=False)
    designer = """<details class="card" id="web-designer"><summary>Experiment Designer · draft profiles</summary>
<p>Design a single run, multi-seed batch or parameter sweep. No data or credentials are required. Browser checks cover schema and common bounds; plugin hooks and deployment preflight require Local Studio.</p>
<div class="fields" id="web-design-fields"></div>
<div class="component-grid" id="web-design-components"></div>
<label>Ordered defense stages (JSON array of id and params)<textarea id="web-design-defenses" rows="3">[]</textarea></label>
<div class="fields">
<label>Mode<select id="web-design-mode"><option value="single">Single experiment</option><option value="batch">Multi-seed batch</option><option value="sweep">Parameter sweep</option></select></label>
<label>Campaign seeds<input id="web-design-seeds" value="0,1,2,3,4,5,6,7,8,9,10"></label>
<label>Sweep axis<select id="web-design-axis"></select></label>
<label>Sweep levels<input id="web-design-levels" placeholder="Comma-separated values"></label>
</div><div class="result-actions"><button type="button" class="secondary" id="web-design-axes">Read current sweep axes</button>
<button type="button" id="web-design-download">Download draft JSON</button></div>
<p id="web-design-status" role="status" aria-live="polite"></p>
<p>Validate and export on your PC using the matching ATIMA Studio version:</p>
<pre>atima-studio web-plan atima-web-draft.json --workspace workspace --dataset-root /path/to/prepared/data</pre>
<p>Configure cluster resources locally. No training is started.</p></details>"""
    study = """<details id="web-study" class="card"><summary>Study Exchange · descriptive summaries</summary>
<p>Export selected-folder results as a deliberately reduced, reviewable summary. Import multiple summary files to compare reported observations side by side. The summaries omit full training provenance, raw files and original run names; they do not establish controlled paired effects or justify pooling seeds across studies.</p>
<label>Study title<input id="web-study-title" maxlength="120" value="My study"></label>
<div class="result-actions"><button type="button" id="web-study-prepare">Prepare export preview</button><button type="button" id="web-study-download" disabled>Download reviewed study</button></div>
<details><summary>Exact export content · review before sharing</summary><pre id="web-study-preview"></pre></details>
<label>Import study summary JSON files<input type="file" id="web-study-import" accept=".json,application/json" multiple></label>
<div class="fields"><label>Metric<select id="web-study-metric"></select></label><label>Filter study and conditions<input id="web-study-filter" type="search"></label></div>
<button type="button" class="secondary" id="web-study-clear">Clear imported studies and preview</button>
<p id="web-study-status" role="status" aria-live="polite"></p><div id="web-study-output"></div></details>"""
    scripts = '<script defer src="./web-catalog.js"></script>' + "".join(f'<script defer src="./{name}"></script>' for name in ASSETS if name.endswith(".js"))
    html = f"""<!doctype html>
<html lang="en" data-theme="dark"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="description" content="Local-first research viewer for federated network intrusion detection experiments.">
<title>ATIMA Web Studio · Results Explorer</title>
<link rel="icon" href="./atima-shield-hd.png">
<link rel="stylesheet" href="./style.css"><link rel="stylesheet" href="./web.css">{scripts}
</head><body class="web-viewer"><a class="skip-link" href="#main-content">Skip to analysis</a>
<main id="main-content"><header class="web-header"><div class="web-brand">
<img src="./atima-shield-hd.png" width="38" height="38" alt=""><strong>ATIMA-FL</strong>
<nav aria-label="Studio"><a href="#results">Results</a><a href="#web-designer">Designer</a><a href="#web-study">Study Exchange</a></nav></div>
<div class="header-tools"><label>Language<select id="web-language"><option value="en">English</option><option value="it">Italiano</option></select></label>
<button type="button" class="theme-toggle" id="web-theme">Light mode</button></div></header>
<section class="fl-mast"><div><p class="fl-caption">ATIMA / Web Studio</p>
<h1>Results Explorer</h1>
<p>Compare each attack with its No Attack control, seed by seed.</p>
<a class="fl-open" href="#local-results-folder">Choose a results folder <span aria-hidden="true">↓</span></a>
</div><svg class="fl-network" viewBox="760 68 560 192" aria-hidden="true" focusable="false"><defs>
<linearGradient id="depth" x2="0" y2="1"><stop stop-color="#214958"/><stop offset="1" stop-color="#092736"/></linearGradient>
<linearGradient id="tile" x2="1" y2="0.6"><stop stop-color="#d5fff1"/><stop offset="1" stop-color="#62c6af"/></linearGradient>
<pattern id="grid" width="64" height="32" patternUnits="userSpaceOnUse"><path d="M0 16 32 0 64 16 32 32Z" fill="none" stroke="#54818b" stroke-width=".65"/></pattern>
<clipPath id="cut"><path d="M760 68H1320V260H760Z"/></clipPath>
<g id="unit"><path d="M-17 0 0 8.5 17 0V7L0 16 -17 7Z" fill="#287d79"/><path d="M0 8.5 17 0V7L0 16Z" fill="#17535a"/><path d="M-17 0 0 -8.5 17 0 0 8.5Z" fill="url(#tile)" stroke="#d7fff8" stroke-width=".75"/></g>
<g id="layer"><path d="M-51 0 0 25.5 51 0V8L0 34 -51 8Z" fill="url(#depth)" stroke="#619eaa"/><path d="M-51 0 0 -25.5 51 0 0 25.5Z" fill="#244e5e" stroke="#9cd2d5"/><path d="M-33 0 0 -16.5 33 0 0 16.5Z" fill="none" stroke="#6b9aaa"/><path d="M0 25.5V34" stroke="#98cacc"/></g>
</defs><g clip-path="url(#cut)"><path d="M760 165 1040 25 1340 175 1060 315Z" fill="url(#grid)" opacity=".37"/>
<g transform="translate(1044 164)"><path d="M-209 -2 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="-142.12" cy="-1.36" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="-209;0;-209" dur="4.8s" begin="0s" repeatCount="1"/><animate attributeName="cy" values="-2;0;-2" dur="4.8s" begin="0s" repeatCount="1"/></circle>
<path d="M-144 -35 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="-97.92" cy="-23.8" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="-144;0;-144" dur="4.8s" begin="-0.43s" repeatCount="1"/><animate attributeName="cy" values="-35;0;-35" dur="4.8s" begin="-0.43s" repeatCount="1"/></circle>
<path d="M-78 -68 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="-53.040000000000006" cy="-46.24" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="-78;0;-78" dur="4.8s" begin="-0.86s" repeatCount="1"/><animate attributeName="cy" values="-68;0;-68" dur="4.8s" begin="-0.86s" repeatCount="1"/></circle>
<path d="M72 -68 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="48.96" cy="-46.24" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="72;0;72" dur="4.8s" begin="-1.29s" repeatCount="1"/><animate attributeName="cy" values="-68;0;-68" dur="4.8s" begin="-1.29s" repeatCount="1"/></circle>
<path d="M138 -35 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="93.84" cy="-23.8" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="138;0;138" dur="4.8s" begin="-1.72s" repeatCount="1"/><animate attributeName="cy" values="-35;0;-35" dur="4.8s" begin="-1.72s" repeatCount="1"/></circle>
<path d="M205 -2 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="139.4" cy="-1.36" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="205;0;205" dur="4.8s" begin="-2.15s" repeatCount="1"/><animate attributeName="cy" values="-2;0;-2" dur="4.8s" begin="-2.15s" repeatCount="1"/></circle>
<path d="M140 31 0 0" stroke="#ffaa76" stroke-width="1.6" fill="none" stroke-dasharray="5 4"/><circle cx="95.2" cy="21.080000000000002" class="packet" r="3" fill="#ffaa76"><animate attributeName="cx" values="140;0;140" dur="4.8s" begin="-2.58s" repeatCount="1"/><animate attributeName="cy" values="31;0;31" dur="4.8s" begin="-2.58s" repeatCount="1"/></circle>
<path d="M74 64 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="50.32" cy="43.52" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="74;0;74" dur="4.8s" begin="-3.01s" repeatCount="1"/><animate attributeName="cy" values="64;0;64" dur="4.8s" begin="-3.01s" repeatCount="1"/></circle>
<path d="M-80 64 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="-54.400000000000006" cy="43.52" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="-80;0;-80" dur="4.8s" begin="-3.44s" repeatCount="1"/><animate attributeName="cy" values="64;0;64" dur="4.8s" begin="-3.44s" repeatCount="1"/></circle>
<path d="M-146 31 0 0" stroke="#69b0b4" stroke-width="1.6" fill="none" /><circle cx="-99.28" cy="21.080000000000002" class="packet" r="3" fill="#b0f8e6"><animate attributeName="cx" values="-146;0;-146" dur="4.8s" begin="-3.87s" repeatCount="1"/><animate attributeName="cy" values="31;0;31" dur="4.8s" begin="-3.87s" repeatCount="1"/></circle><use href="#unit" x="-209" y="-2"/>
<use href="#unit" x="-144" y="-35"/>
<use href="#unit" x="-78" y="-68"/>
<use href="#unit" x="72" y="-68"/>
<use href="#unit" x="138" y="-35"/>
<use href="#unit" x="205" y="-2"/>
<use href="#unit" x="140" y="31"/><path transform="translate(140 31)" d="M-17 0 0 -8.5 17 0 0 8.5Z" fill="#ffac7e"/>
<use href="#unit" x="74" y="64"/>
<use href="#unit" x="-80" y="64"/>
<use href="#unit" x="-146" y="31"/><use href="#layer" y="-3"/><use href="#layer" y="-17"/><use href="#layer" y="-31"/>
<path d="M-23 -31 0 -43 23 -31 0 -19Z" fill="#8ae3c8"/><path d="M-12 -31 0 -37 12 -31 0 -25Z" fill="#123d49"/>
</g></g>
</svg></section>
<details class="web-privacy"><summary>Files stay on this device</summary>
<p>Only application files are served. Experiment data is read in this tab. The network illustration is schematic. Recorded summaries do not independently verify experiments. Logits require test_logits.json. Training and authoritative plan validation run locally.</p></details>
<noscript><p>JavaScript is required to read and analyze local files.</p></noscript>
{results}
{designer}
{study}
<footer class="web-footer">ATIMA-FL · Research software · Static local-first viewer</footer>
</main></body></html>"""
    output.mkdir(parents=True, exist_ok=False)
    for name in ASSETS:
        shutil.copyfile(STATIC / name, output / name)
    shutil.copyfile(STATIC / "web.css", output / "web.css")
    (output / "index.html").write_text(html, encoding="utf-8")
    (output / "web-catalog.js").write_text("const ATIMA_WEB_CATALOG = " + catalog + ";\n", encoding="utf-8")
    (output / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
