# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/report_text.py
"""Localized text and the self-contained HTML template of report exports (T6.14a).

``TEXT`` holds three complete translations (``en``, ``ja``, ``vi``) with identical key
sets. ``TEMPLATE`` is rendered with Jinja autoescaping and strict undefined variables;
the only raw markup it ever receives is the base64 SVG data URIs built by
:mod:`vibechem_engine.report` (``plot.src``).
"""

from __future__ import annotations

TEXT: dict[str, dict[str, str]] = {
    "en": {
        "title": "VibeChem analysis report",
        "section_provenance": "Provenance",
        "section_steps": "Pipeline steps",
        "section_results": "Results",
        "section_metrics": "Metrics",
        "section_outer_folds": "Outer folds",
        "section_plots": "Plots",
        "section_predictions": "Predictions",
        "section_methods": "Methods",
        "section_bibliography": "Bibliography",
        "section_bibtex": "BibTeX",
        "section_ris": "RIS",
        "header_metric": "Metric",
        "header_value": "Value",
        "header_fold": "Fold",
        "header_repeat": "Repeat",
        "header_chain": "Chain",
        "header_n_lv": "Latent variables",
        "header_inner_rmsecv": "Inner RMSECV",
        "header_block": "Block",
        "header_version": "Version",
        "header_parameters": "Parameters",
        "header_dataset": "Dataset",
        "header_data_hash": "Data hash",
        "header_samples": "Samples",
        "label_project": "Project",
        "label_vibechem_version": "VibeChem version",
        "label_core_version": "VibeChem core version",
        "label_run_id": "Run ID",
        "label_seed": "Seed",
        "label_started": "Started",
        "label_finished": "Finished",
        "label_cores": "Cores",
        "label_data_hash": "Data hash",
        "label_dataset": "Dataset",
        "label_pipeline": "Pipeline",
        "label_pipeline_id": "Pipeline ID",
        "label_revision": "Revision",
        "label_node": "Node",
        "label_block": "Block",
        "label_version": "Version",
        "label_parameters": "Parameters",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_generated": "Generated",
        "label_y_unit": "Y unit",
        "showing_rows": "showing {shown} of {total}",
        "not_a_number": "n/a",
        "leakage_warning": "Warning: these results were not computed leakage-safe. Validation rows may have influenced fitting, so the numbers below are optimistic.",
        "plot_alt": "Measured versus predicted values",
        "methods_data": "The analysis used {datasets} ({n_samples} samples in total).",
        "methods_steps": "The pipeline applied the following steps in order: {steps}.",
        "methods_validation_cv": (
            "Model performance was estimated by cross-validation over {n_folds} folds."
        ),
        "methods_validation_nested_cv": (
            "Model performance was estimated by nested cross-validation with {n_folds} outer folds."
        ),
        "methods_validation_test_set": (
            "Model performance was evaluated on an independent test set."
        ),
        "methods_validation_permutation": (
            "Model performance was assessed by permutation testing."
        ),
        "methods_validation_search": (
            "Model and preprocessing settings were selected by grid search with cross-validation."
        ),
        "methods_validation_statistics": (
            "Statistical tests were used to compare and summarize the results."
        ),
        "methods_seed_version": ("The run used random seed {seed} and VibeChem {version}."),
    },
    "ja": {
        "title": "VibeChem 解析レポート",
        "section_provenance": "実行情報",
        "section_steps": "パイプラインの処理手順",
        "section_results": "結果",
        "section_metrics": "評価指標",
        "section_outer_folds": "外側分割",
        "section_plots": "図",
        "section_predictions": "予測値",
        "section_methods": "手法",
        "section_bibliography": "参考文献",
        "section_bibtex": "BibTeX",
        "section_ris": "RIS",
        "header_metric": "指標",
        "header_value": "値",
        "header_fold": "分割",
        "header_repeat": "反復",
        "header_chain": "前処理連鎖",
        "header_n_lv": "潜在変数数",
        "header_inner_rmsecv": "内側 RMSECV",
        "header_block": "ブロック",
        "header_version": "バージョン",
        "header_parameters": "パラメータ",
        "header_dataset": "データセット",
        "header_data_hash": "データハッシュ",
        "header_samples": "サンプル数",
        "label_project": "プロジェクト",
        "label_vibechem_version": "VibeChem バージョン",
        "label_core_version": "VibeChem コアバージョン",
        "label_run_id": "実行 ID",
        "label_seed": "シード",
        "label_started": "開始",
        "label_finished": "終了",
        "label_cores": "コア数",
        "label_data_hash": "データハッシュ",
        "label_dataset": "データセット",
        "label_pipeline": "パイプライン",
        "label_pipeline_id": "パイプライン ID",
        "label_revision": "リビジョン",
        "label_node": "ノード",
        "label_block": "ブロック",
        "label_version": "バージョン",
        "label_parameters": "パラメータ",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_generated": "生成日時",
        "label_y_unit": "Y の単位",
        "showing_rows": "{shown} / {total} 行を表示",
        "not_a_number": "該当なし",
        "leakage_warning": "警告: この結果はリーク防止の条件を満たしていません。検証データが学習に影響した可能性があり、以下の数値は楽観的です。",
        "plot_alt": "実測値と予測値の散布図",
        "methods_data": "解析には{datasets}、合計{n_samples}サンプルを使用した。",
        "methods_steps": "パイプラインでは次の処理を順に適用した。{steps}。",
        "methods_validation_cv": "モデル性能は{n_folds}分割の交差検証で評価した。",
        "methods_validation_nested_cv": (
            "モデル性能は{n_folds}個の外側分割によるネスト付き交差検証で評価した。"
        ),
        "methods_validation_test_set": "モデル性能は独立したテストセットで評価した。",
        "methods_validation_permutation": "モデル性能は置換検定によって評価した。",
        "methods_validation_search": (
            "モデルと前処理の設定は交差検証を用いたグリッドサーチで選択した。"
        ),
        "methods_validation_statistics": "結果の比較と要約には統計検定を用いた。",
        "methods_seed_version": "実行には乱数シード {seed} と VibeChem {version} を使用した。",
    },
    "vi": {
        "title": "Báo cáo phân tích VibeChem",
        "section_provenance": "Nguồn gốc thực thi",
        "section_steps": "Các bước của quy trình",
        "section_results": "Kết quả",
        "section_metrics": "Chỉ số đánh giá",
        "section_outer_folds": "Các gập ngoài",
        "section_plots": "Biểu đồ",
        "section_predictions": "Giá trị dự đoán",
        "section_methods": "Phương pháp",
        "section_bibliography": "Tài liệu tham khảo",
        "section_bibtex": "BibTeX",
        "section_ris": "RIS",
        "header_metric": "Chỉ số",
        "header_value": "Giá trị",
        "header_fold": "Gập",
        "header_repeat": "Lặp lại",
        "header_chain": "Chuỗi tiền xử lý",
        "header_n_lv": "Biến tiềm ẩn",
        "header_inner_rmsecv": "RMSECV nội",
        "header_block": "Khối",
        "header_version": "Phiên bản",
        "header_parameters": "Tham số",
        "header_dataset": "Bộ dữ liệu",
        "header_data_hash": "Mã băm dữ liệu",
        "header_samples": "Số mẫu",
        "label_project": "Dự án",
        "label_vibechem_version": "Phiên bản VibeChem",
        "label_core_version": "Phiên bản lõi VibeChem",
        "label_run_id": "Mã lần chạy",
        "label_seed": "Hạt giống",
        "label_started": "Bắt đầu",
        "label_finished": "Kết thúc",
        "label_cores": "Số luồng",
        "label_data_hash": "Mã băm dữ liệu",
        "label_dataset": "Bộ dữ liệu",
        "label_pipeline": "Quy trình",
        "label_pipeline_id": "Mã quy trình",
        "label_revision": "Phiên bản sửa đổi",
        "label_node": "Nút",
        "label_block": "Khối",
        "label_version": "Phiên bản",
        "label_parameters": "Tham số",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_generated": "Thời điểm tạo",
        "label_y_unit": "Đơn vị Y",
        "showing_rows": "đang hiển thị {shown} trên {total}",
        "not_a_number": "không có",
        "leakage_warning": "Cảnh báo: kết quả này không đảm bảo chống rò rỉ dữ liệu. Dữ liệu kiểm định có thể đã ảnh hưởng đến việc huấn luyện, nên các số liệu dưới đây quá lạc quan.",
        "plot_alt": "Đồ thị giá trị đo và giá trị dự đoán",
        "methods_data": "Phân tích sử dụng {datasets} (tổng cộng {n_samples} mẫu).",
        "methods_steps": "Quy trình đã áp dụng các bước sau theo thứ tự: {steps}.",
        "methods_validation_cv": (
            "Hiệu năng mô hình được ước lượng bằng kiểm định chéo với {n_folds} gập."
        ),
        "methods_validation_nested_cv": (
            "Hiệu năng mô hình được ước lượng bằng kiểm định chéo lồng nhau với "
            "{n_folds} gập ngoài."
        ),
        "methods_validation_test_set": (
            "Hiệu năng mô hình được đánh giá trên tập kiểm tra độc lập."
        ),
        "methods_validation_permutation": (
            "Hiệu năng mô hình được đánh giá bằng kiểm định hoán vị."
        ),
        "methods_validation_search": (
            "Cấu hình mô hình và tiền xử lý được chọn bằng tìm kiếm lưới kết hợp kiểm định chéo."
        ),
        "methods_validation_statistics": (
            "Các kiểm định thống kê được dùng để so sánh và tóm tắt kết quả."
        ),
        "methods_seed_version": (
            "Lần chạy sử dụng hạt giống ngẫu nhiên {seed} và VibeChem {version}."
        ),
    },
}

# Jinja template, rendered with autoescape=True and StrictUndefined. Every dynamic
# value goes through normal {{ }} escaping. plot.src is a base64 SVG data URI that we
# generated ourselves in report._plots (only base64 characters), so escaping it changes
# nothing and no |safe filter is needed.
TEMPLATE = """<!DOCTYPE html>
<html lang="{{ lang }}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{ t.title }}</title>
<style>
.warning { border: 1px solid currentColor; padding: 0.5em 0.75em; }
  html { font-size: 100%; }
  body {
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    line-height: 1.5;
    color: #1a1a1a;
    background: #ffffff;
    max-width: 60rem;
    margin: 0 auto;
    padding: 1.5rem;
  }
  h1 { font-size: 1.75rem; margin: 0 0 1.25rem; }
  h2 { font-size: 1.35rem; margin: 2rem 0 0.75rem; border-bottom: 0.0625rem solid #d0d0d0; padding-bottom: 0.25rem; }
  h3 { font-size: 1.1rem; margin: 1.25rem 0 0.5rem; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin: 0.5rem 0 1rem; }
  th, td { padding: 0.35rem 0.5rem; border-bottom: 0.0625rem solid #e0e0e0; text-align: left; vertical-align: top; }
  th { background: #f5f5f5; font-weight: 600; }
  td.num { font-variant-numeric: tabular-nums; }
  code, pre { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.9rem; }
  pre { white-space: pre-wrap; word-break: break-word; background: #f7f7f7; padding: 0.75rem; border-radius: 0.25rem; }
  figure { margin: 1rem 0; }
  img { max-width: 100%; height: auto; display: block; }
  ol { padding-left: 1.5rem; }
  li { margin-bottom: 0.35rem; }
</style>
</head>
<body>
<h1>{{ t.title }}</h1>

<section id="provenance">
<h2>{{ t.section_provenance }}</h2>
<table>
<tbody>
{% for row in provenance_rows %}
<tr><th>{{ row.label }}</th><td>{{ row.value }}</td></tr>
{% endfor %}
</tbody>
</table>

<h3>{{ t.label_dataset }}</h3>
<table>
<thead><tr><th>{{ t.header_dataset }}</th><th>{{ t.header_samples }}</th><th>{{ t.header_data_hash }}</th></tr></thead>
<tbody>
{% for row in dataset_rows %}
<tr><td>{{ row.name }}</td><td class="num">{{ row.n_samples }}</td><td><code>{{ row.data_hash }}</code></td></tr>
{% endfor %}
</tbody>
</table>

<h3>{{ t.section_steps }}</h3>
<table>
<thead><tr><th>{{ t.header_block }}</th><th>{{ t.header_version }}</th><th>{{ t.header_parameters }}</th></tr></thead>
<tbody>
{% for row in step_rows %}
<tr><td>{{ row.block }}</td><td class="num">{{ row.version }}</td><td>{{ row.parameters }}</td></tr>
{% endfor %}
</tbody>
</table>
</section>

<section id="results">
<h2>{{ t.section_results }}</h2>
{% if y_unit %}
<p>{{ t.label_y_unit }}: {{ y_unit }}</p>
{% endif %}
{% if not leakage_safe %}
<p class="warning"><strong>{{ t.leakage_warning }}</strong></p>
{% endif %}
{% if metric_rows %}
<h3>{{ t.section_metrics }}</h3>
<table>
<thead><tr><th>{{ t.header_metric }}</th><th>{{ t.header_value }}</th></tr></thead>
<tbody>
{% for row in metric_rows %}
<tr><td>{{ row.name }}</td><td class="num">{{ row.value }}</td></tr>
{% endfor %}
</tbody>
</table>
{% endif %}
{% if outer_rows %}
<h3>{{ t.section_outer_folds }}</h3>
<table>
<thead><tr>
<th>{{ t.header_fold }}</th><th>{{ t.header_repeat }}</th><th>{{ t.header_chain }}</th>
<th>{{ t.header_n_lv }}</th><th>{{ t.header_inner_rmsecv }}</th>
</tr></thead>
<tbody>
{% for row in outer_rows %}
<tr><td class="num">{{ row.fold }}</td><td class="num">{{ row.repeat }}</td><td>{{ row.chain }}</td><td class="num">{{ row.n_lv }}</td><td class="num">{{ row.inner_rmsecv }}</td></tr>
{% endfor %}
</tbody>
</table>
{% endif %}
</section>

{% if plots %}
<section id="plots">
<h2>{{ t.section_plots }}</h2>
{% for plot in plots %}
<figure><img alt="{{ plot.alt }}" src="{{ plot.src }}"></figure>
{% endfor %}
</section>
{% endif %}

{% if prediction_columns %}
<section id="predictions">
<h2>{{ t.section_predictions }}</h2>
<p>{{ showing_rows }}</p>
<table>
<thead><tr>
{% for column in prediction_columns %}<th>{{ column }}</th>{% endfor %}
</tr></thead>
<tbody>
{% for row in prediction_rows %}
<tr>{% for value in row %}<td>{{ value }}</td>{% endfor %}</tr>
{% endfor %}
</tbody>
</table>
</section>
{% endif %}

{% if methods_paragraph %}
<section id="methods">
<h2>{{ t.section_methods }}</h2>
<p>{{ methods_paragraph }}</p>
</section>
{% endif %}

{% if bibliography %}
<section id="bibliography">
<h2>{{ t.section_bibliography }}</h2>
<ol>
{% for item in bibliography.entries %}
<li>{{ item }}</li>
{% endfor %}
</ol>
<h3>{{ bibliography.heading }}</h3>
<pre>{{ bibliography.text }}</pre>
</section>
{% endif %}
</body>
</html>
"""
