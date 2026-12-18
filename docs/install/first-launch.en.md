# Install VibeChem and open it the first time

English · [日本語](first-launch.ja.md) · [Tiếng Việt](first-launch.vi.md)

VibeChem's installers are not signed with a paid developer certificate yet, so Windows and macOS warn you the first time. The steps below get you past that warning. Only do this for a file you downloaded from the [VibeChem releases page](https://github.com/PengooNg/VibeChem/releases).

You don't need to install Python, and VibeChem works offline.

## Which file to download

| Your computer | File |
|---|---|
| Windows (64-bit Intel or AMD) | `VibeChem-<version>-win-x64.exe` |
| Mac with an Apple chip (M1 or later) | `VibeChem-<version>-mac-arm64.dmg` |
| Mac with an Intel processor | `VibeChem-<version>-mac-x64.dmg` |
| Ubuntu or Debian | `VibeChem-<version>-linux-amd64.deb` |
| Other Linux | `VibeChem-<version>-linux-x86_64.AppImage` |

On a Mac, the Apple menu > **About This Mac** shows "Chip: Apple …" or "Processor: … Intel …".

## Windows

1. Double-click the `.exe` file. If your browser says the file is not commonly downloaded, choose to keep it.
2. A blue window says **Windows protected your PC**. Click **More info**.
3. Click **Run anyway**.
4. The installer runs without asking questions and then opens VibeChem.

Next time, start VibeChem from the Start menu. The warning does not come back.

## macOS

1. Double-click the `.dmg` file and drag **VibeChem** into **Applications**.
2. Open VibeChem from Applications. macOS says it cannot check the app. Close that message with **Done** (or **Cancel**). Don't move the app to the Trash.
3. Open **System Settings > Privacy & Security** and scroll down to **Security**.
4. Next to the line about VibeChem, click **Open Anyway**, then confirm with your password.
5. Click **Open** in the last message.

On macOS 14 or earlier you can instead Control-click VibeChem in Applications, choose **Open**, and click **Open** again.

## Linux

**Ubuntu or Debian (`.deb`).** In a terminal, in the folder with the download:

```bash
sudo apt install ./VibeChem-<version>-linux-amd64.deb
```

Then start VibeChem from your application menu.

**AppImage.** Make the file executable, then run it:

```bash
chmod +x VibeChem-<version>-linux-x86_64.AppImage
./VibeChem-<version>-linux-x86_64.AppImage
```

If the message mentions `libfuse.so.2`, install it with `sudo apt install libfuse2` (on Ubuntu 24.04 or later the package is `libfuse2t64`). If the AppImage still does not start, use the `.deb` package.

## You are in

The first window looks like this. To begin, click **New project** (the page icon at the top left) and choose an empty folder.

![VibeChem's first window: block list on the left, empty canvas, "No project open" at the top](img/first-window.en.png)

Then click **Import data** in the top bar and pick your spectra file; VibeChem shows a preview and suggests a role for each column. On the empty canvas, **Start from a template** builds a ready pipeline (for example NIR PLS with nested cross-validation) around your data. If you prefer a step-by-step list to the canvas, switch the view at the top from **Canvas** to **Guided**.

You can change the language under the gear icon at the top right.
