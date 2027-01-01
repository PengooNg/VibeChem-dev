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
        "title": "VibeChem analysis report, {date}",
        "section_results": "Result",
        "section_warnings": "Warnings",
        "section_data": "Data",
        "section_steps": "Pipeline steps",
        "section_metrics": "All metrics",
        "section_diagnostics": "Diagnostics",
        "section_outer_folds": "Outer folds",
        "section_predictions": "Predictions",
        "section_methods": "Methods",
        "section_bibliography": "References",
        "section_bibtex": "References as BibTeX",
        "section_ris": "References as RIS",
        "section_repeat": "How to repeat this",
        "all_settings": "All settings",
        "header_metric": "Metric",
        "header_value": "Value",
        "header_step": "Step",
        "header_setting": "Setting",
        "header_version": "Version",
        "header_dataset": "Dataset",
        "header_data_hash": "Data fingerprint",
        "header_samples": "Samples",
        "header_model": "Model",
        "header_column": "Y column",
        "header_chain": "Preprocessing",
        "header_inner_error": "Inner error",
        "col_sample": "Sample",
        "col_row": "Row",
        "col_fold": "Fold",
        "col_repeat": "Repeat",
        "col_measured": "{column}, measured",
        "col_predicted": "{column}, predicted",
        "col_class_true": "True class",
        "col_class_pred": "Predicted class",
        "col_score": "Score, {name}",
        "col_member": "Belongs to {name}",
        "col_leverage": "Leverage",
        "col_n_lv": "Latent variables",
        "label_predicted": "Predicted",
        "classes": "Classes {names}",
        "label_model": "Model",
        "label_samples": "Samples",
        "samples_all": "{n} from {datasets}",
        "samples_part": "{n} of {total} from {datasets}",
        "label_checked": "Checked by",
        "check_cv": "Cross-validation, {n_folds} folds",
        "check_nested_cv": "Nested cross-validation, {n_folds} outer folds",
        "check_test_set": "Separate test set",
        "check_permutation": "Permutation test",
        "check_search": "Cross-validation of every combination",
        "no_results": "There are no results to show here yet. Reports show the results of tests such as Validation. Add one if there is none, then run the pipeline.",
        "failed": "Could not be calculated",
        "default_settings": "Default settings",
        "yes": "Yes",
        "no": "No",
        "not_set": "Not set",
        "no_step": "none",
        "no_preprocessing": "No preprocessing",
        "or": " or ",
        "inside": "inside each fold: {name}",
        "from_column": "Folds from the column {column}",
        "label_project": "Project",
        "label_vibechem_version": "VibeChem",
        "label_core_version": "VibeChem methods",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_result": "Result",
        "label_pipeline": "Pipeline",
        "label_pipeline_id": "Pipeline ID",
        "label_revision": "Pipeline revision",
        "label_run_id": "Run ID",
        "label_seed": "Random seed",
        "label_started": "Run started",
        "label_finished": "Run finished",
        "label_cores": "Processor cores",
        "label_generated": "Report written",
        "showing_rows": "The first {shown} of {total} rows.",
        "showing_columns": "The first {shown} of {total} columns.",
        "not_a_number": "not available",
        "leakage_warning": "These numbers look better than they are. Samples used to check the model may also have been used to build it. Keep them apart and run again.",
        "plot_caption": "Predicted against measured values. On the grey line both are equal.",
        "plot_caption_model": "{model}: predicted against measured values. On the grey line both are equal.",
        "methods_data": "The analysis used {datasets} ({n_samples} samples in total).",
        "methods_steps": "The pipeline applied these steps in order: {steps}.",
        "methods_selected_steps": "This report covers these nodes of the pipeline: {steps}.",
        "methods_validation_cv": "Model performance was estimated by cross-validation over {n_folds} folds.",
        "methods_validation_nested_cv": "Model performance was estimated by nested cross-validation with {n_folds} outer folds.",
        "methods_validation_test_set": "Model performance was evaluated on an independent test set.",
        "methods_validation_permutation": "Model performance was assessed by permutation testing.",
        "methods_validation_search": "Model and preprocessing settings were chosen by grid search with cross-validation.",
        "methods_validation_statistics": "Statistical tests were used to compare and summarize the results.",
        "methods_seed_version": "The run used random seed {seed} and VibeChem {version}.",
        "methods_seed": "The run used random seed {seed}.",
        "methods_version": "The run used VibeChem {version}.",
        "canvas_alt": "Picture of the pipeline",
        "canvas_missing": "There is no picture of the pipeline for this report.",
        "label_output": "Output",
        "label_variables": "Variables",
        "label_axis": "Axis range",
        "label_signal": "Signal",
        "label_components": "Components",
        "label_variance_explained": "Variance explained",
        "label_cumulative_variance": "Cumulative variance",
        "header_component": "Component",
        "section_output_table": "Output table",
        "plot_caption_spectra": "Representative spectra from {step}.",
        "plot_caption_scores": "Score scatter plot from {step}.",
        "plot_caption_coefficients": "Model coefficients from {step}.",
        "plot_caption_figure": "Figure output from {step}.",
    },
    "ja": {
        "title": "VibeChem 解析レポート（{date}）",
        "section_results": "結果",
        "section_warnings": "警告",
        "section_data": "データ",
        "section_steps": "パイプラインの手順",
        "section_metrics": "すべての評価指標",
        "section_diagnostics": "診断",
        "section_outer_folds": "外側のフォールド",
        "section_predictions": "予測値",
        "section_methods": "手法",
        "section_bibliography": "参考文献",
        "section_bibtex": "BibTeX 形式の参考文献",
        "section_ris": "RIS 形式の参考文献",
        "section_repeat": "この解析を再現するには",
        "all_settings": "すべての設定",
        "header_metric": "指標",
        "header_value": "値",
        "header_step": "手順",
        "header_setting": "設定",
        "header_version": "バージョン",
        "header_dataset": "データセット",
        "header_data_hash": "データの照合コード",
        "header_samples": "サンプル数",
        "header_model": "モデル",
        "header_column": "Y 列",
        "header_chain": "前処理",
        "header_inner_error": "内側の誤差",
        "col_sample": "サンプル",
        "col_row": "行",
        "col_fold": "フォールド",
        "col_repeat": "繰り返し",
        "col_measured": "{column} の実測値",
        "col_predicted": "{column} の予測値",
        "col_class_true": "実際のクラス",
        "col_class_pred": "予測クラス",
        "col_score": "{name} のスコア",
        "col_member": "{name} に属する",
        "col_leverage": "レバレッジ",
        "col_n_lv": "潜在変数の数",
        "label_predicted": "予測した項目",
        "classes": "クラス {names}",
        "label_model": "モデル",
        "label_samples": "サンプル",
        "samples_all": "{datasets} の {n} 個",
        "samples_part": "{datasets} の {total} 個中 {n} 個",
        "label_checked": "検証方法",
        "check_cv": "{n_folds} 分割の交差検証",
        "check_nested_cv": "外側 {n_folds} 分割のネスト交差検証",
        "check_test_set": "独立したテストセット",
        "check_permutation": "置換検定",
        "check_search": "すべての組み合わせの交差検証",
        "no_results": "ここに表示できる結果はまだありません。レポートには「検証」などのテストの結果が載ります。テストがなければ追加し、パイプラインを実行してください。",
        "failed": "計算できませんでした",
        "default_settings": "初期設定のまま",
        "yes": "はい",
        "no": "いいえ",
        "not_set": "未設定",
        "no_step": "なし",
        "no_preprocessing": "前処理なし",
        "or": " または ",
        "inside": "各フォールドの内側：{name}",
        "from_column": "列 {column} によるフォールド",
        "label_project": "プロジェクト",
        "label_vibechem_version": "VibeChem",
        "label_core_version": "VibeChem 計算ライブラリ",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_result": "結果",
        "label_pipeline": "パイプライン",
        "label_pipeline_id": "パイプライン ID",
        "label_revision": "パイプラインの改訂番号",
        "label_run_id": "実行 ID",
        "label_seed": "乱数シード",
        "label_started": "実行開始",
        "label_finished": "実行終了",
        "label_cores": "使用した CPU コア数",
        "label_generated": "レポート作成",
        "showing_rows": "全 {total} 行のうち先頭の {shown} 行です。",
        "showing_columns": "全 {total} 列のうち先頭の {shown} 列です。",
        "not_a_number": "該当なし",
        "leakage_warning": "この数値は実際より良く見えています。モデルの検証に使ったサンプルが、モデルの作成にも使われた可能性があります。両者を分けて、もう一度実行してください。",
        "plot_caption": "実測値に対する予測値です。灰色の線上では両者が等しくなります。",
        "plot_caption_model": "{model}：実測値に対する予測値です。灰色の線上では両者が等しくなります。",
        "methods_data": "解析には{datasets}（合計{n_samples}サンプル）を使用した。",
        "methods_steps": "パイプラインでは次の処理を順に適用した。{steps}。",
        "methods_selected_steps": "本レポートはパイプラインの次のノードを対象とする。{steps}。",
        "methods_validation_cv": "モデル性能は{n_folds}分割の交差検証で評価した。",
        "methods_validation_nested_cv": "モデル性能は外側{n_folds}分割のネスト交差検証で評価した。",
        "methods_validation_test_set": "モデル性能は独立したテストセットで評価した。",
        "methods_validation_permutation": "モデル性能は置換検定で評価した。",
        "methods_validation_search": "モデルと前処理の設定は、交差検証を用いたグリッドサーチで選択した。",
        "methods_validation_statistics": "結果の比較と要約には統計検定を用いた。",
        "methods_seed_version": "実行には乱数シード {seed} と VibeChem {version} を使用した。",
        "methods_seed": "実行には乱数シード {seed} を使用した。",
        "methods_version": "実行には VibeChem {version} を使用した。",
        "canvas_alt": "パイプラインの画像",
        "canvas_missing": "このレポートにはパイプラインの画像がありません。",
        "label_output": "出力",
        "label_variables": "変数数",
        "label_axis": "軸の範囲",
        "label_signal": "信号",
        "label_components": "成分数",
        "label_variance_explained": "寄与率",
        "label_cumulative_variance": "累積寄与率",
        "header_component": "成分",
        "section_output_table": "出力テーブル",
        "plot_caption_spectra": "{step} の代表スペクトル。",
        "plot_caption_scores": "{step} のスコア散布図。",
        "plot_caption_coefficients": "{step} の回帰係数。",
        "plot_caption_figure": "{step} の図出力。",
    },
    "vi": {
        "title": "Báo cáo phân tích VibeChem, {date}",
        "section_results": "Kết quả",
        "section_warnings": "Cảnh báo",
        "section_data": "Dữ liệu",
        "section_steps": "Các bước của pipeline",
        "section_metrics": "Tất cả chỉ số đánh giá",
        "section_diagnostics": "Chẩn đoán",
        "section_outer_folds": "Các fold ngoài",
        "section_predictions": "Giá trị dự đoán",
        "section_methods": "Phương pháp",
        "section_bibliography": "Tài liệu tham khảo",
        "section_bibtex": "Tài liệu tham khảo dạng BibTeX",
        "section_ris": "Tài liệu tham khảo dạng RIS",
        "section_repeat": "Cách lặp lại phân tích này",
        "all_settings": "Tất cả thiết lập",
        "header_metric": "Chỉ số",
        "header_value": "Giá trị",
        "header_step": "Bước",
        "header_setting": "Thiết lập",
        "header_version": "Phiên bản",
        "header_dataset": "Bộ dữ liệu",
        "header_data_hash": "Mã nhận dạng dữ liệu",
        "header_samples": "Số mẫu",
        "header_model": "Mô hình",
        "header_column": "Cột Y",
        "header_chain": "Tiền xử lý",
        "header_inner_error": "Sai số bên trong",
        "col_sample": "Mẫu",
        "col_row": "Hàng",
        "col_fold": "Fold",
        "col_repeat": "Lần lặp",
        "col_measured": "{column}, giá trị đo",
        "col_predicted": "{column}, giá trị dự đoán",
        "col_class_true": "Lớp thực",
        "col_class_pred": "Lớp dự đoán",
        "col_score": "Điểm, {name}",
        "col_member": "Thuộc {name}",
        "col_leverage": "Đòn bẩy",
        "col_n_lv": "Số biến ẩn",
        "label_predicted": "Đại lượng dự đoán",
        "classes": "Các lớp {names}",
        "label_model": "Mô hình",
        "label_samples": "Mẫu",
        "samples_all": "{n} mẫu của {datasets}",
        "samples_part": "{n} trong {total} mẫu của {datasets}",
        "label_checked": "Kiểm tra bằng",
        "check_cv": "Kiểm định chéo, {n_folds} fold",
        "check_nested_cv": "Kiểm định chéo lồng nhau, {n_folds} fold ngoài",
        "check_test_set": "Tập kiểm tra riêng",
        "check_permutation": "Kiểm định hoán vị",
        "check_search": "Kiểm định chéo mọi tổ hợp",
        "no_results": "Ở đây chưa có kết quả nào để hiển thị. Báo cáo trình bày kết quả của các bước kiểm tra như Kiểm định. Hãy thêm một bước nếu chưa có, rồi chạy pipeline.",
        "failed": "Không tính được",
        "default_settings": "Thiết lập mặc định",
        "yes": "Có",
        "no": "Không",
        "not_set": "Chưa đặt",
        "no_step": "không có",
        "no_preprocessing": "Không tiền xử lý",
        "or": " hoặc ",
        "inside": "bên trong mỗi fold: {name}",
        "from_column": "Fold theo cột {column}",
        "label_project": "Dự án",
        "label_vibechem_version": "VibeChem",
        "label_core_version": "Thư viện tính toán VibeChem",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_result": "Kết quả",
        "label_pipeline": "Pipeline",
        "label_pipeline_id": "Mã pipeline",
        "label_revision": "Số lần sửa pipeline",
        "label_run_id": "Mã lần chạy",
        "label_seed": "Số khởi tạo",
        "label_started": "Bắt đầu chạy",
        "label_finished": "Chạy xong",
        "label_cores": "Số lõi CPU đã dùng",
        "label_generated": "Lập báo cáo",
        "showing_rows": "{shown} hàng đầu trong {total} hàng.",
        "showing_columns": "{shown} cột đầu trong {total} cột.",
        "not_a_number": "không có",
        "leakage_warning": "Các số liệu này tốt hơn thực tế. Mẫu dùng để kiểm tra mô hình có thể cũng đã được dùng để xây dựng mô hình. Hãy tách riêng chúng rồi chạy lại.",
        "plot_caption": "Giá trị dự đoán so với giá trị đo. Trên đường màu xám, hai giá trị bằng nhau.",
        "plot_caption_model": "{model}: giá trị dự đoán so với giá trị đo. Trên đường màu xám, hai giá trị bằng nhau.",
        "methods_data": "Phân tích sử dụng {datasets} (tổng cộng {n_samples} mẫu).",
        "methods_steps": "Pipeline đã áp dụng lần lượt các bước sau: {steps}.",
        "methods_selected_steps": "Báo cáo này gồm các nút sau của pipeline: {steps}.",
        "methods_validation_cv": "Hiệu năng mô hình được ước lượng bằng kiểm định chéo với {n_folds} fold.",
        "methods_validation_nested_cv": "Hiệu năng mô hình được ước lượng bằng kiểm định chéo lồng nhau với {n_folds} fold ngoài.",
        "methods_validation_test_set": "Hiệu năng mô hình được đánh giá trên tập kiểm tra độc lập.",
        "methods_validation_permutation": "Hiệu năng mô hình được đánh giá bằng kiểm định hoán vị.",
        "methods_validation_search": "Thiết lập của mô hình và tiền xử lý được chọn bằng tìm kiếm lưới kết hợp kiểm định chéo.",
        "methods_validation_statistics": "Các kiểm định thống kê được dùng để so sánh và tóm tắt kết quả.",
        "methods_seed_version": "Lần chạy sử dụng số khởi tạo {seed} và VibeChem {version}.",
        "methods_seed": "Lần chạy sử dụng số khởi tạo {seed}.",
        "methods_version": "Lần chạy sử dụng VibeChem {version}.",
        "canvas_alt": "Hình ảnh pipeline",
        "canvas_missing": "Báo cáo này không có hình ảnh pipeline.",
        "label_output": "Đầu ra",
        "label_variables": "Số biến",
        "label_axis": "Dải trục",
        "label_signal": "Tín hiệu",
        "label_components": "Số thành phần",
        "label_variance_explained": "Phương sai giải thích",
        "label_cumulative_variance": "Phương sai tích lũy",
        "header_component": "Thành phần",
        "section_output_table": "Bảng đầu ra",
        "plot_caption_spectra": "Phổ đại diện từ {step}.",
        "plot_caption_scores": "Biểu đồ phân tán điểm số từ {step}.",
        "plot_caption_coefficients": "Hệ số mô hình từ {step}.",
        "plot_caption_figure": "Biểu đồ đầu ra từ {step}.",
    },
    "zh": {
        "title": "VibeChem 分析报告，{date}",
        "section_results": "结果",
        "section_warnings": "警告",
        "section_data": "数据",
        "section_steps": "流程步骤",
        "section_metrics": "全部评价指标",
        "section_diagnostics": "诊断",
        "section_outer_folds": "外层折",
        "section_predictions": "预测值",
        "section_methods": "方法",
        "section_bibliography": "参考文献",
        "section_bibtex": "BibTeX 格式的参考文献",
        "section_ris": "RIS 格式的参考文献",
        "section_repeat": "如何重复此分析",
        "all_settings": "全部设置",
        "header_metric": "指标",
        "header_value": "值",
        "header_step": "步骤",
        "header_setting": "设置",
        "header_version": "版本",
        "header_dataset": "数据集",
        "header_data_hash": "数据校验码",
        "header_samples": "样品数",
        "header_model": "模型",
        "header_column": "Y 列",
        "header_chain": "预处理",
        "header_inner_error": "内层误差",
        "col_sample": "样品",
        "col_row": "行",
        "col_fold": "折",
        "col_repeat": "重复",
        "col_measured": "{column} 实测值",
        "col_predicted": "{column} 预测值",
        "col_class_true": "真实类别",
        "col_class_pred": "预测类别",
        "col_score": "{name} 得分",
        "col_member": "属于 {name}",
        "col_leverage": "杠杆值",
        "col_n_lv": "潜变量数",
        "label_predicted": "预测对象",
        "classes": "类别 {names}",
        "label_model": "模型",
        "label_samples": "样品",
        "samples_all": "{datasets} 的 {n} 个样品",
        "samples_part": "{datasets} 的 {total} 个样品中的 {n} 个",
        "label_checked": "验证方式",
        "check_cv": "{n_folds} 折交叉验证",
        "check_nested_cv": "嵌套交叉验证，外层 {n_folds} 折",
        "check_test_set": "独立测试集",
        "check_permutation": "置换检验",
        "check_search": "对每个组合进行交叉验证",
        "no_results": "此处尚无可显示的结果。报告展示“验证”等检验的结果。如果还没有检验，请先添加，然后运行流程。",
        "failed": "无法计算",
        "default_settings": "默认设置",
        "yes": "是",
        "no": "否",
        "not_set": "未设置",
        "no_step": "无",
        "no_preprocessing": "无预处理",
        "or": " 或 ",
        "inside": "每折内部：{name}",
        "from_column": "按列 {column} 分折",
        "label_project": "项目",
        "label_vibechem_version": "VibeChem",
        "label_core_version": "VibeChem 计算库",
        "label_python": "Python",
        "label_numpy": "NumPy",
        "label_result": "结果",
        "label_pipeline": "流程",
        "label_pipeline_id": "流程 ID",
        "label_revision": "流程修订号",
        "label_run_id": "运行 ID",
        "label_seed": "随机种子",
        "label_started": "运行开始",
        "label_finished": "运行结束",
        "label_cores": "使用的 CPU 核心数",
        "label_generated": "报告生成",
        "showing_rows": "共 {total} 行，显示前 {shown} 行。",
        "showing_columns": "共 {total} 列，显示前 {shown} 列。",
        "not_a_number": "无",
        "leakage_warning": "这些数值比实际情况偏好。用于检验模型的样品可能也参与了建模。请将两者分开后重新运行。",
        "plot_caption": "预测值与实测值的对比。灰线上两者相等。",
        "plot_caption_model": "{model}：预测值与实测值的对比。灰线上两者相等。",
        "methods_data": "分析使用了 {datasets}（共 {n_samples} 个样品）。",
        "methods_steps": "流程依次执行了以下步骤：{steps}。",
        "methods_selected_steps": "本报告涵盖流程中的以下节点：{steps}。",
        "methods_validation_cv": "采用 {n_folds} 折交叉验证评估模型性能。",
        "methods_validation_nested_cv": "采用嵌套交叉验证评估模型性能，外层共 {n_folds} 折。",
        "methods_validation_test_set": "使用独立测试集评估模型性能。",
        "methods_validation_permutation": "采用置换检验评估模型性能。",
        "methods_validation_search": "通过结合交叉验证的网格搜索选择模型和预处理设置。",
        "methods_validation_statistics": "采用统计检验对结果进行比较和汇总。",
        "methods_seed_version": "运行使用的随机种子为 {seed}，软件为 VibeChem {version}。",
        "methods_seed": "运行使用的随机种子为 {seed}。",
        "methods_version": "运行使用的软件为 VibeChem {version}。",
        "canvas_alt": "流程图",
        "canvas_missing": "本报告没有流程图。",
        "label_output": "输出",
        "label_variables": "变量数",
        "label_axis": "坐标轴范围",
        "label_signal": "信号",
        "label_components": "主成分数",
        "label_variance_explained": "解释方差",
        "label_cumulative_variance": "累积解释方差",
        "header_component": "成分",
        "section_output_table": "输出表",
        "plot_caption_spectra": "{step} 的代表光谱。",
        "plot_caption_scores": "{step} 的得分散点图。",
        "plot_caption_coefficients": "{step} 的模型系数。",
        "plot_caption_figure": "{step} 的图输出。",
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
<title>{{ title }}</title>
<style>
  @page { size: A4; margin: 15mm; }
  html { font-size: 100%; }
  body {
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    line-height: 1.5;
    color: #1a1a1a;
    background: #ffffff;
    max-width: 50rem;
    margin: 0 auto;
    padding: 1.5rem;
    overflow-wrap: break-word;
  }
  :lang(zh) body { font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif; }
  h1 { font-size: 1.75rem; line-height: 1.25; margin: 0; }
  .byline { color: #595959; margin: 0.25rem 0 0; }
  h2 { font-size: 1.3rem; margin: 2rem 0 0.5rem; }
  h3 { font-size: 1rem; margin: 1.25rem 0 0.25rem; }
  h1, h2, h3 { break-after: avoid; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; margin: 0.5rem 0 1rem; }
  th, td { padding: 0.3rem 0.75rem 0.3rem 0; border-bottom: 0.0625rem solid #e0e0e0; text-align: left; vertical-align: top; }
  th { font-weight: 600; }
  thead th { border-bottom-color: #8c8c8c; vertical-align: bottom; }
  tbody th { width: 38%; font-weight: 400; color: #595959; }
  .num { text-align: right; }
  td.num { white-space: nowrap; }
  .long { overflow-wrap: anywhere; }
  .wide { font-size: 0.8rem; }
  .wide th, .wide td { padding-right: 0.4rem; }
  tr { break-inside: avoid; }
  .warning { border: 0.0625rem solid currentColor; padding: 0.5em 0.75em; }
  pre { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.8rem; white-space: pre-wrap; background: #f7f7f7; padding: 0.75rem; }
  figure { margin: 1rem 0; break-inside: avoid; }
  figcaption { color: #595959; font-size: 0.875rem; margin-top: 0.25rem; }
  img { max-width: 100%; height: auto; display: block; }
  ol { padding-left: 1.5rem; }
  li { margin-bottom: 0.35rem; }
  @media print { html { font-size: 80%; } body { max-width: none; padding: 0; } }
</style>
</head>
<body>
<h1>{{ title }}</h1>
<p class="byline">{{ byline }}</p>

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
<figure><img alt="{{ block.text }}" src="{{ data_uri(block) }}"><figcaption>{{ block.text }}</figcaption></figure>
{% elif block.kind == "list" %}
<ol>
{% for item in block.items %}
<li>{{ item }}</li>
{% endfor %}
</ol>
{% elif block.kind == "code" %}
<pre>{{ block.text }}</pre>
{% elif block.kind == "table" %}
<table{% if block.headers | length > 6 %} class="wide"{% endif %}>
{% if block.headers %}
<thead><tr>{% for header in block.headers %}<th{% if loop.index0 in block.numeric %} class="num{% if is_long(header) %} long{% endif %}"{% elif is_long(header) %} class="long"{% endif %}>{{ header }}</th>{% endfor %}</tr></thead>
{% endif %}
<tbody>
{% for row in block.rows %}
<tr>{% for cell in row %}{% if loop.first and not block.headers %}<th>{{ cell }}</th>{% elif loop.index0 in block.numeric %}<td class="num">{{ cell }}</td>{% elif is_long(cell) %}<td class="long">{{ cell }}</td>{% else %}<td>{{ cell }}</td>{% endif %}{% endfor %}</tr>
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
