"""Real-browser smoke test for the static viewer, using synthetic evidence only."""
import json
import hashlib
import shutil
from pathlib import Path
import argparse
from tempfile import TemporaryDirectory
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial

from playwright.sync_api import sync_playwright, expect


def fixture(seed, attack):
    keys = ("train", "validation", "test", "feature_schema.json", "label_mapping.json",
            "preprocessor.json", "assignment", "client_0", "client_1")
    config = {
        "seed": seed, "attack": attack, "attack_params": {} if attack == "none" else {"factor": 2},
        "malicious_clients": [] if attack == "none" else [0], "clients": 2, "servers": 1,
        "dataset": "edge_iiot", "dataset_params": {"task": "binary"}, "partition": "iid",
        "partition_params": {}, "model": "mlp", "model_params": {}, "rounds": 5,
        "local_epochs": 3, "num_classes": 2, "training_method": "standard", "evaluation_scope": "shared", "aggregation": "fedavg", "aggregation_params": {}, "defenses": [],
        "optimizer": "adam", "optimizer_params": {}, "loss": "cross_entropy", "loss_params": {},
        "batch_size": 128, "learning_rate": 0.001, "attack_start": 1, "attack_end": 5,
    }
    return {"status": "complete", "last_valid_round": 5, "pair_id": f"fixture-{seed}",
            "config": config, "dataset_audit": {"task": "binary", "classes": ["benign", "dos"],
            "hashes": {k: hashlib.sha256(k.encode()).hexdigest() for k in keys}},
            "source_identity": {"version": "fixture"}, "runtime": {"device": "cpu"}}


def write_fixture(root, seed, attack):
    directory = root / f"{attack}-{seed}"
    directory.mkdir()
    manifest = fixture(seed, attack)
    good = attack == "none"
    matrix = [[2, 0], [0, 2]] if good else [[2, 0], [2, 0]]
    test = {"samples": 4, "macro_f1": 1.0 if good else 1/3,
            "accuracy": 1.0 if good else 0.5, "confusion_matrix": matrix,
            "per_class": {
                "benign": {"support": 2, "recall": 1, "precision": 1 if good else 0.5,
                           "f1-score": 1 if good else 2/3},
                "dos": {"support": 2, "recall": 1 if good else 0,
                        "precision": 1 if good else 0, "f1-score": 1 if good else 0},
            }}
    for name, value in [("manifest.json", manifest), ("final_metrics.json", {"test": test}),
                        ("validation_history.json", [{"round": 1, "macro_f1": test["macro_f1"]},
                                                     {"round": 5, "macro_f1": test["macro_f1"]}])]:
        (directory / name).write_text(json.dumps(value), encoding="utf-8")
    if not good:
        (directory / "test_logits.json").write_text(json.dumps({
            "schema_version": 1, "split": "test", "classes": ["benign", "dos"],
            "labels": [0, 1], "logits": [[2, 0], [1, 0]],
        }), encoding="utf-8")


def check_browser(origin, root, engine="chromium"):
    with sync_playwright() as p:
        browser = getattr(p, engine).launch()
        page = browser.new_page(viewport={"width": 1280, "height": 850})
        page.emulate_media(reduced_motion="reduce")
        errors, requests = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda req: requests.append((req.method, req.url)))
        page.goto(origin, wait_until="networkidle")
        expect(page.locator("#local-results-status")).to_contain_text("Choose a local folder")
        assert not errors, errors
        assert all(method == "GET" and url.startswith(origin) for method, url in requests), requests
        assert "connect-src 'none'" in page.locator("meta[http-equiv=Content-Security-Policy]").get_attribute("content")
        # Block every request after the static assets have loaded.
        page.route("**/*", lambda route: route.abort())
        count = len(requests)
        page.locator("#web-designer > summary").click()
        assert page.locator("#web-design-seed-range").is_hidden()
        assert page.locator("#web-design-seed").is_visible()
        assert page.locator("#web-design-components .parameter-guide").count() == 8
        assert "L2 regularization" in page.locator("#web-design-components").text_content()
        page.locator("#web-language").select_option("it")
        assert "Regolarizzazione L2" in page.locator("#web-design-components").text_content()
        page.locator("#web-language").select_option("en")
        with page.expect_download() as draft_event:
            page.locator("#web-design-download").click()
        draft = json.loads(Path(draft_event.value.path()).read_text(encoding="utf-8"))
        assert draft["schema_version"] == 1 and draft["mode"] == "single"
        assert not {"dataset_root", "output_root", "plugin_directory"} & set(draft["config"])
        page.locator("#web-design-mode").select_option("batch")
        assert page.locator("#web-design-seed").is_hidden()
        assert page.locator("#web-design-seed-range").is_visible()
        expect(page.locator("#web-design-seed-end")).to_have_value("9")
        page.locator("#web-design-seed-start").fill("10")
        expect(page.locator("#web-design-seed-end")).to_have_value("19")
        expect(page.locator("#web-design-seed-summary")).to_contain_text("10 total")
        with page.expect_download() as batch_event:
            page.locator("#web-design-download").click()
        batch = json.loads(Path(batch_event.value.path()).read_text(encoding="utf-8"))
        assert batch["seeds"] == list(range(10, 20))
        page.locator("#web-designer > summary").click()
        page.locator("#local-results-folder").set_input_files(str(root))
        expect(page.locator("#local-results-status")).to_contain_text("4 experiments read locally", timeout=60000)
        report = page.locator("#research-explorer")
        report.locator('[data-view="report"]').click()
        expect(report.locator("canvas")).to_be_visible()
        def matrix_preview_color():
            return page.evaluate("""() => {
                const canvas=document.querySelector('#research-explorer canvas'),ctx=canvas.getContext('2d');
                const x=Math.round((190+20)*1.5),y=Math.round((341+20)*1.5);
                const actual=[...ctx.getImageData(x,y,1,1).data].slice(0,3);
                const dark=document.documentElement.dataset.theme==='dark';
                const expected=WebReport.matrixColors(1,dark).bg.match(/\\d+/g).map(Number);
                return {dark,actual,expected};
            }""")
        assert page.evaluate("document.documentElement.dataset.theme") == "dark"
        assert matrix_preview_color()["actual"] == matrix_preview_color()["expected"]
        # A normalized HTML matrix keeps both palettes in CSS variables, so a
        # theme switch updates already-rendered cells without reloading results.
        html_matrix = page.evaluate("""() => {
            const grid=document.createElement('div');grid.className='manual-matrix-grid';grid.id='matrix-theme-check';
            const root=document.querySelector('#results');root.append(grid);
            grid.append(matrixView(['benign','dos'],[[.5,.5],[.25,.75]],'theme check',true));
            const cell=grid.querySelector('.matrix-cell');
            return getComputedStyle(cell).backgroundColor;
        }""")
        layouts = page.evaluate("""() => {
            const root=document.querySelector('#results');
            return [2,5,16].map(n=>{
                const grid=document.createElement('div');grid.className='manual-matrix-grid';grid.style.width='100%';
                const labels=Array.from({length:n},(_,i)=>'class '+i);
                grid.append(matrixView(labels,labels.map((_,i)=>labels.map((__,j)=>i===j?1:0)),'layout '+n,true));
                root.append(grid);
                const a=grid.getBoundingClientRect(),b=grid.firstElementChild.getBoundingClientRect();
                const offset=Math.abs((a.left+a.width/2)-(b.left+b.width/2));grid.remove();
                return {classes:n,offset};
            });
        }""")
        assert all(item["offset"] < 2 for item in layouts), layouts
        page.locator("#web-theme").click()
        expect(page.locator("html")).to_have_attribute("data-theme", "light")
        light_preview = matrix_preview_color()
        assert light_preview["dark"] is False and light_preview["actual"] == light_preview["expected"], light_preview
        light_html_matrix = page.locator("#matrix-theme-check .matrix-cell").first.evaluate("el=>getComputedStyle(el).backgroundColor")
        assert light_html_matrix != html_matrix, (html_matrix, light_html_matrix)
        page.locator("#web-theme").click()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        page.locator("#matrix-theme-check").evaluate("el=>el.remove()")
        for mode in ("one", "all"):
            print(f"Checking {engine} PDF export ({mode})", flush=True)
            try:
                with page.expect_download() as exported:
                    report.locator(f'[data-pdf="{mode}"]').click()
            except Exception:
                print(report.inner_text(), errors)
                raise
            payload = Path(exported.value.path()).read_bytes()
            assert payload.startswith(b"%PDF-1.4") and payload.rstrip().endswith(b"%%EOF")
            pages = payload.count(b"/Type /Page ")
            assert pages == (1 if mode == "one" else report.locator(".report-controls select").first.locator("option").count())
            assert str(root).encode() not in payload
        page.locator("#seed-results-panel > summary").click()
        expect(page.locator("#seed-analysis-output")).to_contain_text("2/2")
        expect(page.locator("#seed-analysis-output")).to_contain_text("Metadata-matched attack minus clean")
        expect(page.locator("#seed-analysis-output")).to_contain_text("Mean normalized confusion matrices")
        with page.expect_download() as event:
            page.get_by_role("button", name="Export aggregate metrics CSV").click()
        download = event.value
        assert download.suggested_filename == "atima_cohort_metrics.csv"
        report = Path(download.path()).read_text(encoding="utf-8")
        assert "Matched clean mean" in report and str(root) not in report
        # Exercise a real IndexedDB structured-cloned directory handle on this
        # secure loopback origin, without requiring an OS permission dialog.
        if page.evaluate("typeof navigator.storage?.getDirectory === 'function' && typeof window.showDirectoryPicker === 'function'"):
            assert page.evaluate("""async () => {
          const root = await navigator.storage.getDirectory();
          const dir = await root.getDirectoryHandle('fixture-folder', {create:true});
          await ATIMAFolderAccess.remember(dir);
          const saved = await ATIMAFolderAccess.recall();
          const same = await saved.isSameEntry(dir);
          await ATIMAFolderAccess.forget();
          return same && !(await ATIMAFolderAccess.recall());
        }""")
        page.locator("#web-study > summary").click()
        page.locator("#web-study-prepare").click()
        with page.expect_download() as study_event:
            page.locator("#web-study-download").click()
        summary_path = Path(study_event.value.path())
        summary = json.loads(summary_path.read_text(encoding="utf-8"))
        assert len(summary["observations"]) == 4
        assert summary["version"] == 2
        assert all(len(r["condition_sha256"]) == 64 for r in summary["observations"])
        assert sum("matched_clean_id" in r for r in summary["observations"]) == 2
        assert str(root) not in json.dumps(summary)
        first = root / "study-a.json"
        first.write_text(json.dumps(summary), encoding="utf-8")
        summary["title"] = "Second study"
        second = root / "study-b.json"
        second.write_text(json.dumps(summary), encoding="utf-8")
        page.locator("#web-study-import").set_input_files([str(first), str(second)])
        expect(page.locator("#web-study-output")).to_contain_text("2 studies")
        expect(page.locator("#web-study-output")).to_contain_text("8 matching observations")
        expect(page.locator("#web-study-output")).to_contain_text("2 matching recorded conditions")
        expect(page.locator("#web-study-output")).to_contain_text("Declared full-condition fingerprint match")
        expect(page.locator("#web-study-output")).to_contain_text("SD of paired delta")
        page.locator("#web-study-clear").click()
        page.locator("#web-study > summary").click()
        page.locator("#local-logits-panel summary").click()
        page.locator("#local-logits-analyze").click()
        expect(page.locator("#local-logits-output")).to_contain_text("50.00%")
        page.locator("#local-results-reset").click()
        expect(page.locator("#local-results-status")).to_contain_text("Choose a local folder")
        assert not [(method, url) for method, url in requests[count:] if url.startswith(("http:", "https:"))], requests[count:]
        assert not errors, errors
        assert page.evaluate("document.cookie") == ""
        # Recheck responsive layout without reading or transmitting any real data.
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2")
        browser.close()

    print("Static viewer passed real-browser local import, aggregation, logits, reset and offline-network checks.")


def check_archive(origin, root, engine="chromium", expected=None):
    """Test actual selected-folder rendering; never publish the directory."""
    from time import perf_counter

    with sync_playwright() as p:
        browser = getattr(p, engine).launch()
        page = browser.new_page(viewport={"width": 1280, "height": 850})
        errors, requests = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda req: requests.append((req.method, req.url)))
        page.goto(origin, wait_until="networkidle")
        expect(page.locator("#local-results-status")).to_contain_text("Choose a local folder")
        page.route("**/*", lambda route: route.abort())
        count = len(requests)
        start = perf_counter()
        page.locator("#local-results-folder").set_input_files(str(root))
        expect(page.locator("#local-results-status")).to_contain_text("experiments read locally", timeout=90000)
        page.wait_for_function("availableResults.length > 0 && !document.getElementById('refresh-results').disabled", timeout=90000)
        result = page.evaluate("""() => ({
            runs: availableResults.length,
            complete: availableResults.filter(r => r.status === 'complete').length,
            failures: localResultEvidence.errors.length,
            reportHeaders: [...document.querySelectorAll('#results-list details')].filter(d => !d.querySelector('details')).length
        })""")
        if expected is not None:
            assert result["runs"] == expected, result
        assert result["failures"] == 0, result
        assert result["reportHeaders"] == result["runs"], result
        elapsed = perf_counter() - start
        # Individual reports are lazy: exercise every report, then close it.
        # Do not retain hundreds of expanded SVGs at once.
        result["renderedReports"] = page.evaluate("""async () => {
            const leaf = [...document.querySelectorAll('#results-list details')].filter(d => !d.querySelector('details'));
            let n = 0;
            for(const report of leaf){
                report.open = true;
                // dispatchEvent is deterministic, even if the parent group is collapsed.
                report.dispatchEvent(new Event('toggle'));
                if(!report.querySelector('.result-report-content'))throw Error('Missing individual report content');
                n++;
                report.open = false;
                await new Promise(resolve => setTimeout(resolve, 0));
            }
            return n;
        }""")
        assert result["renderedReports"] == result["runs"], result
        assert not errors, errors
        assert not [(method, url) for method, url in requests[count:] if url.startswith(("http:", "https:"))]
        page.locator("#local-results-reset").click()
        expect(page.locator("#local-results-status")).to_contain_text("Choose a local folder")
        assert page.evaluate("availableResults.length") == 0
        browser.close()
        # No experiment IDs, paths or private metric values are printed.
        print(f"{engine} archive rendering: {result}; initial rendering seconds={elapsed:.3f}")


def main(site, live=False, engine="chromium", archive=None, expected=None, stress=False):
    with TemporaryDirectory() as temp:
        root = Path(temp) / "fixtures"
        root.mkdir()
        for seed in (0, 1):
            for attack in ("none", "update_scaling"):
                write_fixture(root, seed, attack)
        if live:
            # Public application assets only. Never send fixture files to the origin.
            from urllib.request import urlopen
            from urllib.parse import urljoin

            origin = "https://carsor16.github.io/ATIMA-FL/"
            for asset in sorted(Path(site).iterdir()):
                if asset.name == ".nojekyll":
                    continue
                with urlopen(urljoin(origin, asset.name), timeout=20) as response:
                    assert response.geturl().startswith(origin)
                    assert response.read() == asset.read_bytes(), f"Deployed asset differs: {asset.name}"
            check_browser(origin, root, engine)
            print("Live HTTPS site matches the audited static build.")
            return
        www = Path(temp) / "www"
        shutil.copytree(site, www / "ATIMA-FL")
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(www)))
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = f"http://127.0.0.1:{server.server_port}/ATIMA-FL/"
            if archive is not None:
                check_archive(origin, archive, engine, expected)
            else:
                check_browser(origin, root, engine)
                if stress:
                    large_root = Path(temp) / "large"
                    large_root.mkdir()
                    for seed in range(101):
                        for attack in ("none", "update_scaling"):
                            write_fixture(large_root, seed, attack)
                    write_fixture(large_root, 101, "none")
                    check_archive(origin, large_root, engine, 203)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--browser", choices=("chromium", "firefox", "webkit"), default="chromium")
    parser.add_argument("--results-folder", type=Path, help="Private local folder; never added to site")
    parser.add_argument("--expected-runs", type=int)
    parser.add_argument("--stress", action="store_true", help="Also render 203 synthetic experiments")
    args = parser.parse_args()
    if args.live and (args.results_folder or args.stress):
        parser.error("Live audit accepts synthetic smoke fixtures only")
    main(str(args.site.resolve()), args.live, args.browser, args.results_folder, args.expected_runs, args.stress)
