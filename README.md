# ツイ拓（アカウント連携なし）

Xの投稿をWindowsのPCに残すChrome／Edge拡張です。あとで本文やメモから検索し、分類したり、JSON・Markdown・HTMLに書き出したりできます。

**対応環境はWindows 10／11（64ビット）とPC版Chrome／Edgeです。** 配布ZIPにWindows用の保存プログラムが入っています。ツイ拓専用のアカウント登録は不要です。

[配布ページでZIPをダウンロード](https://github.com/wings0178/twitaku/releases/tag/v1.4.12-local)

## 入れ方

1. 配布ページの「Assets」にある `twitaku-local-v1.4.12-windows-x64.zip` をダウンロードします。
2. ZIPを右クリックして「すべて展開」を選び、展開したフォルダー内の「接続設定を登録.cmd」をダブルクリックします。
3. Chromeで `chrome://extensions`、Edgeで `edge://extensions` を開き、デベロッパーモード／開発者モードをオンにします。
4. 「パッケージ化されていない拡張機能を読み込む」／「展開して読み込み」で、展開先の `extension` フォルダーを選びます。
5. Xのタブを再読み込みし、投稿のしおりを押して保存します。ツールバーの「ツイ拓（ローカル版）」から一覧が開きます。

## 保存先

投稿とメモは展開先の `保存データ` に入ります。展開したフォルダーを移した場合は、移動先で接続設定を登録し直し、拡張を読み込み直してください。スマホ同期は搭載していません。Xの「いいね」など、X自体がログインを求める操作には普段のXアカウントを使います。公開動画・GIFの保存を押したときは、動画URLの問い合わせに公開投稿のIDを送る場合があります。

[更新履歴](CHANGELOG.md) · [Chrome公式の読み込み手順](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

