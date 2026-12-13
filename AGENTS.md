# DING Rename Dialog の開発方針

- extensions.gnome.org での公開を想定し、変更時は [GNOME Shell Extensions Review Guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) に従う。
- 機能は GJS と GIO、および GNOME が提供する既存の GObject Introspection API で実装する。Python やシェルの補助スクリプト、独自のネイティブライブラリ、外部コマンドを機能の実行時依存として追加しない。GTK・Gdk は DING のプロセス内で読み込み、GNOME Shell 内では読み込まない。
- DING の起動方法を変更するコードは、拡張の無効化時に解除する。動作確認は標準 DING と対応する ding-sushi の双方で、設定と D-Bus を分離した Wayland 環境を使う。
- 名前変更では元ファイルの同一性を確認し、失敗時は入力を保持する。確定と復元の完了前に拡張側から DING を終了させない。GIO の確認と移動の間に残る競合や、強制終了時の退避先は README に記載する。
