# DING Rename Dialog

Ubuntu 標準の Desktop Icons NG とローカル版 `ding-sushi@jidaikobo.shibata` に対応する、GNOME Shell 50 向けの名前変更ダイアログです。

![名前変更ダイアログ。meeting-notes.txt の拡張子を除いた部分が選択されている](docs/rename-dialog.png)

## 使い方

1. このリポジトリをユーザーの GNOME Shell 拡張ディレクトリに `ding-rename-dialog@jidaikobo.shibata` という名前で配置します。
2. 「拡張機能」で使う DING（標準版かローカル版のどちらか）と DING Rename Dialog を有効にします。一覧に出ない場合はログインし直してください。
3. デスクトップ上の項目を選んで **F2**。**Enter** で確定、**Esc** でキャンセルします。

名前変更には Ubuntu の Python 3 と、上書きを禁止した移動に対応する Linux ファイルシステムが必要です。Nautilus の「元に戻す」履歴には入りません。中断や競合で復元できないファイルは、元のフォルダー内の隠しディレクトリ `.ding-rename-…` に元の名前で残ります。

[GPL-3.0-only](LICENSE)。ダイアログは [Desktop Icons NG](https://gitlab.com/rastersoft/desktop-icons-ng) のローカル改修版から 2026年12月13日に分離・改変しました。
