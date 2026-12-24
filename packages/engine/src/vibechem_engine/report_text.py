# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/report_text.py
# ruff: noqa: RUF001 - Chinese texts use full-width punctuation
"""Localized text and the self-contained HTML template of report exports (T6.14a).

``TEXT`` holds four complete translations (``en``, ``ja``, ``vi``, ``zh``) with identical key
sets. ``TEMPLATE`` is rendered with Jinja autoescaping and strict undefined variables;
it draws the sections and blocks built by :mod:`vibechem_engine.report`, whose pictures are
the only resources and are always base64 data URIs.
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
        "methods_seed": "The run used random seed {seed}.",
        "methods_version": "The run used VibeChem {version}.",
        "methods_selected_steps": "This report covers these blocks of the pipeline: {steps}.",
        "section_canvas": "Pipeline picture",
        "canvas_alt": "Picture of the pipeline on the canvas",
        "canvas_missing": "No picture of the canvas was available for this report.",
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
        "methods_seed": "実行には乱数シード {seed} を使用した。",
        "methods_version": "実行には VibeChem {version} を使用した。",
        "methods_selected_steps": "本レポートはパイプラインの次のブロックを対象とする。{steps}。",
        "section_canvas": "パイプラインの画像",
        "canvas_alt": "キャンバス上のパイプラインの画像",
        "canvas_missing": "このレポートではキャンバスの画像を利用できませんでした。",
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
        "methods_seed": "Lần chạy sử dụng hạt giống ngẫu nhiên {seed}.",
        "methods_version": "Lần chạy sử dụng VibeChem {version}.",
        "methods_selected_steps": "Báo cáo này gồm các khối sau của quy trình: {steps}.",
        "section_canvas": "Hình ảnh quy trình",
        "canvas_alt": "Hình ảnh quy trình trên khung vẽ",
        "canvas_missing": "Không có hình ảnh khung vẽ cho báo cáo này.",
    },
    "zh": {
        "title": "VibeChem 分析报告",
        "section_provenance": "溯源信息",
        "section_steps": "流程步骤",
        "section_results": "结果",
        "section_metrics": "评价指标",
        "section_outer_folds": "外层折",
        "section_plots": "图",
        "section_predictions": "预测值",
        "section_methods": "方法",
        "section_bibliography": "参考文献",
        "section_bibtex": "BibTeX",
        "section_ris": "RIS",
        "header_metric": "指标",
        "header_value": "值",
        "header_fold": "折",
        "header_repeat": "重复",
        "header_chain": "预处理组合",
        "header_n_lv": "潜变量数",
        "header_inner_rmsecv": "内层 RMSECV",
        "header_block": "模块",
        "header_version": "版本",
        "header_parameters": "参数",
        "header_dataset": "数据集",
        "header_data_hash": "数据哈希值",
        "header_samples": "样品数",
        "label_project": "项目",
        "label_vibechem_version": "VibeChem 版本",
        "label_core_version": "VibeChem 核心库版本",
        "label_run_id": "运行 ID",
        "label_seed": "随机种子",
        "label_started": "开始时间",
        "label_finished": "结束时间",
        "label_cores": "使用的核心数",
        "label_data_hash": "数据哈希值",
        "label_dataset": "数据集",
        "label_pipeline": "流程",
        "label_pipeline_id": "流程 ID",
        "label_revision": "修订号",
        "label_node": "节点",
        "label_block": "模块",
        "label_version": "版本",
        "label_parameters": "参数",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_generated": "生成时间",
        "label_y_unit": "Y 的单位",
        "showing_rows": "显示 {shown} 行，共 {total} 行",
        "not_a_number": "无",
        "leakage_warning": "警告：这些结果的计算未能避免数据泄漏。验证数据可能影响了模型拟合，因此以下数值过于乐观。",
        "plot_alt": "预测值对实测值的散点图",
        "methods_data": "分析使用了 {datasets}（共 {n_samples} 个样品）。",
        "methods_steps": "流程依次执行了以下步骤：{steps}。",
        "methods_validation_cv": "采用 {n_folds} 折交叉验证评估模型性能。",
        "methods_validation_nested_cv": ("采用嵌套交叉验证评估模型性能，外层共 {n_folds} 折。"),
        "methods_validation_test_set": "使用独立测试集评估模型性能。",
        "methods_validation_permutation": "采用置换检验评估模型性能。",
        "methods_validation_search": ("通过结合交叉验证的网格搜索选择模型和预处理设置。"),
        "methods_validation_statistics": "采用统计检验对结果进行比较和汇总。",
        "methods_seed_version": "运行使用的随机种子为 {seed}，软件为 VibeChem {version}。",
        "methods_seed": "运行使用的随机种子为 {seed}。",
        "methods_version": "运行使用的软件为 VibeChem {version}。",
        "methods_selected_steps": "本报告涵盖流程中的以下模块：{steps}。",
        "section_canvas": "流程图",
        "canvas_alt": "画布上的流程图",
        "canvas_missing": "本报告没有可用的画布图片。",
    },
}

# Jinja template, rendered with autoescape=True and StrictUndefined. Every dynamic
# value goes through normal {{ }} escaping. data_uri() returns a base64 data URI (only
# base64 characters), so escaping it changes nothing and no |safe filter is needed.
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
  :lang(zh) body { font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif; }
  h1 { font-size: 1.75rem; margin: 0 0 1.25rem; }
  h2 { font-size: 1.35rem; margin: 2rem 0 0.75rem; border-bottom: 0.0625rem solid #d0d0d0; padding-bottom: 0.25rem; }
  h3 { font-size: 1.1rem; margin: 1.25rem 0 0.5rem; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin: 0.5rem 0 1rem; }
  th, td { padding: 0.35rem 0.5rem; border-bottom: 0.0625rem solid #e0e0e0; text-align: left; vertical-align: top; }
  th { background: #f5f5f5; font-weight: 600; }
  td.num { font-variant-numeric: tabular-nums; }
  pre { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.9rem; }
  pre { white-space: pre-wrap; word-break: break-word; background: #f7f7f7; padding: 0.75rem; border-radius: 0.25rem; }
  figure { margin: 1rem 0; }
  img { max-width: 100%; height: auto; display: block; }
  ol { padding-left: 1.5rem; }
  li { margin-bottom: 0.35rem; }
</style>
</head>
<body>
<h1>{{ t.title }}</h1>

{% for section in sections %}
<section id="{{ section.id }}">
<h2>{{ section.title }}</h2>
{% for block in section.blocks %}
{% if block.kind == "heading" %}
<h3>{{ block.text }}</h3>
{% elif block.kind == "text" %}
<p>{{ block.text }}</p>
{% elif block.kind == "warning" %}
<p class="warning"><strong>{{ block.text }}</strong></p>
{% elif block.kind == "picture" %}
<figure><img alt="{{ block.text }}" src="{{ data_uri(block) }}"></figure>
{% elif block.kind == "list" %}
<ol>
{% for item in block.items %}
<li>{{ item }}</li>
{% endfor %}
</ol>
{% elif block.kind == "code" %}
<pre>{{ block.text }}</pre>
{% elif block.kind == "table" %}
<table>
{% if block.headers %}
<thead><tr>{% for header in block.headers %}<th>{{ header }}</th>{% endfor %}</tr></thead>
{% endif %}
<tbody>
{% for row in block.rows %}
<tr>{% for cell in row %}{% if loop.first and not block.headers %}<th>{{ cell }}</th>{% elif loop.index0 in block.numeric %}<td class="num">{{ cell }}</td>{% else %}<td>{{ cell }}</td>{% endif %}{% endfor %}</tr>
{% endfor %}
</tbody>
</table>
{% endif %}
{% endfor %}
</section>
{% endfor %}
</body>
</html>
"""
