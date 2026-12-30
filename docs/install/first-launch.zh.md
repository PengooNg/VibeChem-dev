# 安装 VibeChem 并首次打开

[English](first-launch.en.md) · [日本語](first-launch.ja.md) · [Tiếng Việt](first-launch.vi.md) · 简体中文

VibeChem 的安装程序目前尚未使用付费开发者证书签名，因此 Windows 和 macOS 首次打开时会显示警告。按以下步骤即可绕过该警告。请只对从 [VibeChem 发布页面](https://github.com/PengooNg/VibeChem/releases)下载的文件执行这些操作。

您不需要安装 Python，VibeChem 可离线使用。

## 要下载哪个文件

| 您的电脑 | 文件 |
|---|---|
| Windows（64 位 Intel 或 AMD） | `VibeChem-<版本>-win-x64.exe` |
| 搭载 Apple 芯片的 Mac（M1 及以后） | `VibeChem-<版本>-mac-arm64.dmg` |
| 搭载 Intel 处理器的 Mac | `VibeChem-<版本>-mac-x64.dmg` |
| Ubuntu 或 Debian | `VibeChem-<版本>-linux-amd64.deb` |
| 其他 Linux | `VibeChem-<版本>-linux-x86_64.AppImage` |

在 Mac 上，通过苹果菜单 > **关于本机** 可查看“芯片：Apple …”或“处理器：… Intel …”。

## Windows

1. 双击 `.exe` 文件。如果浏览器提示该文件不常被下载，请选择保留文件。
2. 会出现一个蓝色窗口，显示 **Windows 已保护你的电脑**。点击 **更多信息**。
3. 点击 **仍要运行**。
4. 安装程序会直接运行，不再询问，随后打开 VibeChem。

下次请从开始菜单启动 VibeChem，警告不会再出现。

## macOS

1. 双击 `.dmg` 文件，将 **VibeChem** 拖入 **应用程序**。
2. 从“应用程序”打开 VibeChem。macOS 会提示无法检查该应用，请点击 **完成**（或 **取消**）关闭提示，不要把应用移到废纸篓。
3. 打开 **系统设置 > 隐私与安全性**，向下滚动到 **安全性**。
4. 在 VibeChem 那一行旁边点击 **仍要打开**，然后输入密码确认。
5. 在最后一条提示中点击 **打开**。

在 macOS 14 或更早版本中，也可以在“应用程序”里按住 Control 点击 VibeChem，选择 **打开**，再点击一次 **打开**。

## Linux

**Ubuntu 或 Debian（`.deb`）。** 在下载文件所在文件夹打开终端，运行：

```bash
sudo apt install ./VibeChem-<版本>-linux-amd64.deb
```

然后从应用程序菜单启动 VibeChem。

**AppImage。** 为文件添加可执行权限，然后运行：

```bash
chmod +x VibeChem-<版本>-linux-x86_64.AppImage
./VibeChem-<版本>-linux-x86_64.AppImage
```

如果提示 `libfuse.so.2`，请用 `sudo apt install libfuse2` 安装（Ubuntu 24.04 及以后版本中包名为 `libfuse2t64`）。如果 AppImage 仍无法启动，请改用 `.deb` 包。

## 启动之后

首次启动时，VibeChem 显示起始界面：中央的 **欢迎使用 VibeChem** 卡片上有 **导入数据**、**打开项目**、**新建项目**，以及最近的项目和示例数据集；左侧是 **模块** 菜单；上方是菜单栏（Windows 和 Linux 上为 **文件**、**编辑**、**视图**、**模块**、**运行**、**窗口**、**帮助**）以及 **导入数据**、**打开**、**保存与导出**、**自动运行**、**运行**、**CPU/RAM** 和 **设置** 控件。

开始时点击 **新建项目**（或选择 **文件 → 新建项目**），然后选择一个空文件夹。

![VibeChem 的起始界面（英文界面示例）：左侧为模块菜单，中央为欢迎卡片，标题栏显示“未打开项目”](img/first-window.en.png)

画布随后会显示 **从模板开始** 卡片（例如 **近红外校正：PLS 加嵌套交叉验证**）。点击上方栏的 **导入数据**（或 **文件 → 导入数据**）并选择您的光谱文件，也可以直接把文件拖到窗口中。导入数据窗口会预览每个文件，并为每一列建议 **数据类型**（**数值**、**有序**、**分类**、**文本**、**日期/时间**）和 **角色**（**特征**、**目标**、**因子**、**样品 ID**、**重复测定**、**元数据**、**跳过**）。您可以修改这些选项，然后点击 **导入**。数据会进入画布上的 **数据集** 模块，之后可连接模块菜单中的预处理、划分、验证和模型模块。

点击右上角的齿轮图标（**设置**），可以在 **主题** 中切换日间与夜间（**夜间主题** 开关，也可用 **视图 → 切换日间与夜间主题**），并更改 **语言**（English、日本語、Tiếng Việt、简体中文）。您的选择会保存在这台电脑上。
