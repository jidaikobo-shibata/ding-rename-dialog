# DING Rename Dialog

Ubuntu 標準の Desktop Icons NG 向けの名前変更ダイアログです。Sushi 補助拡張 `ding-sushi@jidaikobo.shibata` と併用でき、GNOME Shell 50 に対応します。

![名前変更ダイアログ。meeting-notes.txt の拡張子を除いた部分が選択されている](docs/rename-dialog.png)

## 使い方

1. このリポジトリをユーザーの GNOME Shell 拡張ディレクトリに `ding-rename-dialog@jidaikobo.shibata` という名前で配置します。
2. 「拡張機能」で Ubuntu 標準 DING と DING Rename Dialog を有効にします。一覧に出ない場合はログインし直してください。
3. デスクトップ上の項目を選んで **F2**。**Enter** で確定、**Esc** でキャンセルします。

**上書きの可能性。** GIO が移動先の存在を確認してから移動を実行するまでの間に、同期アプリなどが同じ名前の項目を作成すると、その項目を上書きし、データを失う場合があります。この制約は、改名先と、処理に失敗して元の名前へ復元する場合の両方に当てはまります。

名前変更は GJS と GIO で実行します。Nautilus の「元に戻す」履歴には入りません。拡張の切り替えでは改名処理の終了を待ちます。復元エラー時は、残ったファイルの場所をダイアログに表示します。強制終了時の退避先は、元のフォルダー内の隠しディレクトリ `.ding-rename-…` です。

## GNOME Extensions 提出用 ZIP

リポジトリのルートで実行します。最後に表示される一時ディレクトリに ZIP が作成されます。

```bash
pack_dir=$(mktemp -d /tmp/ding-rename-dialog-pack.XXXXXX)
gnome-extensions pack --out-dir "$pack_dir" \
  --extra-source=app --extra-source=sushi \
  --extra-source=focus.js --extra-source=LICENSE
printf '%s\n' "$pack_dir"
```

[GPL-3.0-only](LICENSE)。ダイアログは [Desktop Icons NG](https://gitlab.com/rastersoft/desktop-icons-ng) のローカル改修版から 2026年12月13日に分離・改変しました。
