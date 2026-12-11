# VibeChem のインストールと初回起動

[English](first-launch.en.md) · 日本語 · [Tiếng Việt](first-launch.vi.md)

VibeChem のインストーラーには、まだ有料の開発者証明書による署名がありません。そのため、Windows と macOS では最初の一回だけ警告が表示されます。以下の手順で起動できます。この操作は、[VibeChem のリリースページ](https://github.com/PengooNg/VibeChem/releases)からダウンロードしたファイルにだけ行ってください。

Python のインストールは不要です。VibeChem はオフラインで使えます。

## ダウンロードするファイル

| お使いのコンピューター | ファイル |
|---|---|
| Windows（64 ビット、Intel または AMD） | `VibeChem-<バージョン>-win-x64.exe` |
| Apple チップ搭載の Mac（M1 以降） | `VibeChem-<バージョン>-mac-arm64.dmg` |
| Intel プロセッサ搭載の Mac | `VibeChem-<バージョン>-mac-x64.dmg` |
| Ubuntu または Debian | `VibeChem-<バージョン>-linux-amd64.deb` |
| その他の Linux | `VibeChem-<バージョン>-linux-x86_64.AppImage` |

Mac では、Apple メニュー > **この Mac について** に「チップ: Apple …」または「プロセッサ: … Intel …」と表示されます。

## Windows

1. `.exe` ファイルをダブルクリックします。ブラウザーが「一般的にダウンロードされていません」と表示した場合は、ファイルを保持する方を選びます。
2. 青い画面に **Windows によって PC が保護されました** と表示されます。**詳細情報** をクリックします。
3. **実行** をクリックします。
4. インストーラーは何も質問せずに進み、終わると VibeChem が開きます。

次回からはスタートメニューから起動します。警告はもう表示されません。

## macOS

1. `.dmg` ファイルをダブルクリックし、**VibeChem** を **アプリケーション** にドラッグします。
2. アプリケーションから VibeChem を開きます。アプリを確認できないという内容のメッセージが出ます。**完了**（または **キャンセル**）で閉じます。ゴミ箱には入れないでください。
3. **システム設定 > プライバシーとセキュリティ** を開き、**セキュリティ** の欄まで下にスクロールします。
4. VibeChem についての行の横にある **このまま開く** をクリックし、パスワードで確認します。
5. 最後のメッセージで **開く** をクリックします。

macOS 14 以前では、アプリケーションの VibeChem を Control キーを押しながらクリックして **開く** を選び、もう一度 **開く** をクリックする方法も使えます。

## Linux

**Ubuntu または Debian（`.deb`）。** ダウンロードしたフォルダーでターミナルを開き、次を実行します。

```bash
sudo apt install ./VibeChem-<バージョン>-linux-amd64.deb
```

その後、アプリケーションメニューから VibeChem を起動します。

**AppImage。** ファイルに実行権限を付けてから起動します。

```bash
chmod +x VibeChem-<バージョン>-linux-x86_64.AppImage
./VibeChem-<バージョン>-linux-x86_64.AppImage
```

メッセージに `libfuse.so.2` が出る場合は `sudo apt install libfuse2` でインストールします（Ubuntu 24.04 以降のパッケージ名は `libfuse2t64`）。それでも起動しない場合は `.deb` パッケージを使ってください。

## 起動できたら

最初の画面は次のようになります。左上の **新規プロジェクト**（ページのアイコン）をクリックし、空のフォルダーを選ぶと始められます。

![VibeChem の最初の画面。左にブロック一覧、中央に空のキャンバス、上部に「プロジェクト未選択」](img/first-window.ja.png)

言語は右上の歯車アイコンから変更できます。
