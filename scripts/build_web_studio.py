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
<header class="web-header"><div class="web-brand">
<img src="./atima-shield-hd.png" width="38" height="38" alt=""><strong>ATIMA-FL</strong>
<nav aria-label="Studio"><a href="#results"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18M7 15l4-5 4 3 6-8"/></svg>Results</a><a href="#web-designer"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h7m4 0h7M3 17h3m4 0h11M10 4h4v6h-4zM6 14h4v6H6z"/></svg>Designer</a><a href="#web-study"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7h17l-4-4M21 17H4l4 4"/></svg>Study Exchange</a></nav></div>
<div class="header-tools"><label>Language<select id="web-language"><option value="en">English</option><option value="it">Italiano</option></select></label>
<button type="button" class="theme-toggle" id="web-theme">Light mode</button></div></header>
<main id="main-content"><section class="fl-mast"><div><p class="fl-caption">Web Studio</p>
<h1>Results Explorer</h1>
<p>Compare each attack with its No Attack control, seed by seed.</p>
<a class="fl-open" href="#local-results-folder">Choose a results folder <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h7l2 2h9v12H3zM12 11v6m-3-3 3 3 3-3"/></svg></a>
</div><svg class="orbit" viewBox="0 0 480 360" aria-hidden="true">
<defs>
<linearGradient id="glass" x2="1" y2="1"><stop stop-color="#b6c8ff"/><stop offset="1" stop-color="#4247ce"/></linearGradient>
<linearGradient id="edge"><stop stop-color="#262385"/><stop offset="1" stop-color="#7876ed"/></linearGradient>
<pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="currentColor" opacity=".23"/></pattern>
<g id="plane"><path d="M-112 0 0 56 112 0V10L0 66 -112 10Z" fill="url(#edge)"/><path d="M-112 0 0 -56 112 0 0 56Z" fill="url(#glass)" stroke="#d7ddff"/><path d="M-84 0 0 -42 84 0 0 42ZM-56 0 0 -28 56 0 0 28ZM-28 0 0 -14 28 0 0 14Z" fill="none" stroke="#edf2ff" opacity=".7"/></g>
<g id="client"><path d="M-16 0 0 8 16 0V13L0 21 -16 13Z" fill="#4243b1"/><path d="M0 8 16 0V13L0 21Z" fill="#222668"/><path d="M-16 0 0 -8 16 0 0 8Z" fill="#99adff" stroke="#d8dffe"/></g></defs>
<rect width="480" height="360" fill="url(#dots)"/>
<g transform="translate(240 178)"><g fill="none" stroke="currentColor" opacity=".4"><ellipse rx="210" ry="107" stroke-dasharray="3 5"/><ellipse rx="174" ry="85"/><path d="M-227 0H227M0 -154V154M-158 -79 158 79M-158 79 158 -79"/></g>
<use href="#client" x="210" y="-8"/><use href="#client" x="170" y="55"/><use href="#client" x="65" y="94"/><use href="#client" x="-65" y="94"/><use href="#client" x="-170" y="55"/><use href="#client" x="-210" y="-8"/><use href="#client" x="-170" y="-71"/><use href="#client" x="-65" y="-110"/><use href="#client" x="65" y="-110"/><use href="#client" x="170" y="-71"/>
<use href="#plane" y="46"/><use href="#plane" y="14"/><g class="lift"><use href="#plane" y="-18"/><use href="#plane" y="-50"/>
<path d="M-23 -61 0 -49 23 -61V-40L0 -28 -23 -40Z" fill="#db472d"/><path d="M-23 -61 0 -73 23 -61 0 -49Z" fill="#ffb28a"/><path d="M0 -49 23 -61V-40L0 -28Z" fill="#ad3022"/></g></g></svg></section>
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
