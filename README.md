# ツイ拓

Xの投稿をWindowsのPCに保存し、あとで本文・投稿者・メモから検索できるツールです。同じ投稿に複数の分類を付けたり、必要な投稿をMarkdown、JSON、画像付きHTMLなどで書き出したりできます。

## アカウント連携なしで使う

[ツイ拓 ローカル版（Windows）のダウンロードと入れ方](https://github.com/wings0178/twitaku/releases/tag/v1.4.12-local)

Xの投稿を自分のPCに保存する配布版です。Chrome／Edgeの拡張とWindows用の保存プログラムが入っています。

## Windowsで使う

[Windows版ZIPをダウンロード](https://github.com/wings0178/twitaku/releases/download/v1.4.8/Twitaku-1.4.8-Windows-x64.zip)

1. ZIPを右クリックして「すべて展開」を選びます。展開したツイ拓のフォルダーを開きます。
2. フォルダー内の「接続設定を登録.cmd」をダブルクリックします。画面に `X_LIBRARY_INSTALLED` と出たら、キーを押して閉じます。
3. Chromeのアドレス欄に `chrome://extensions` と入力します。Edgeなら `edge://extensions` です。
4. デベロッパー モード（Edgeは開発者モード）をオンにします。「パッケージ化されていない拡張機能を読み込む」（Edgeは「展開して読み込み」）を押し、展開したツイ拓の `extension` フォルダーを選びます。
5. Xのタブを再読み込みすると、投稿にツイ拓の栞ボタンが出ます。ブラウザーの拡張機能メニューからツイ拓を開くと保存一覧を見られます。

PCでの保存・検索・分類・書き出しは同期用アカウントの登録なしで使えます。拡張からPCに保存するには、ZIPに同梱のWindowsプログラムが必要です。拡張を使わず、URLを手入力して整理したい場合は `app/X保存庫.exe` を開きます。

[画面付きの導入手順](https://twitaku-sync.pages.dev/help#pc-install)

## スマホでも使う

PCのツイ拓の保存一覧で「設定」→「スマホ同期の設定を開く」を選びます。同期用のアカウントを作成してログインし、「同期済み」と出たら、スマホで[ツイ拓のWeb版](https://twitaku-sync.pages.dev/)を開き、同じアカウントでログインします。

スマホでは同期済みの投稿を閲覧・検索・共有・書き出しできます。メモや分類の編集はPCで行います。[画面付きの同期手順](https://twitaku-sync.pages.dev/help#mobile-start)

## 保存データ

- PCの保存庫はSQLiteです。接続設定の登録時、展開したフォルダーに `保存データ` を作ります。
- 登録時に取得できた本文と画像へのリンクを記録します。画像付きHTMLにはその時点で配信元から取得できた画像を埋め込みます。
- [「小話」](https://twitaku-sync.pages.dev/help#making-of)に開発の経緯と構造図があります。

## ソースからビルドする

Windows x64で、Python、PyInstallerとNode.jsを用意し、`node build.cjs` を実行すると `app` 以下に実行ファイルができます。同じソースからWeb版を生成する場合は `node build-web.mjs` を実行します。動作確認時のバージョンは [BUILD-VERSIONS.md](BUILD-VERSIONS.md) を参照してください。

[保存形式](FORMAT.md) · [同梱ライブラリと参考資料](CREDITS.md)
