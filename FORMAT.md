# 保存形式 v4・通信形式 v1

SQLite user_version=4。postsの固定IDはUUID文字列。Xのsource_idは整数化しない文字列で、sourceとsource_idの組み合わせは一意。

- posts：id、source、source_id、url、original_url、author、posted_at、saved_at、updated_at、note、unread、important、revision、deleted_at、liked_at、avatar_url。
- snapshots：id、post_id、captured_at、text、scope、links（JSON配列文字列）、quote_url、hash、media（JSON配列文字列）、context（JSONオブジェクト文字列）。
- categories：id、name、position。post_categories：post_id、category_id。
- operations：操作ID、確定した保存結果、日時。再送の重複防止に保持。
- metadata：バックアップなどの状態。
- search：再生成可能なFTS5 trigram索引。1～2文字の検索は部分一致へ切り替える。検索用正規化は原文に適用しない。

削除はdeleted_atによる論理削除。本文再取得はsnapshotの追加。通常表示は全文確認済み、次に長い本文を優先。本人のメモは原文と分離する。

liked_atは通常のいいね操作から保存した初回日時。Xの現在のいいね状態を同期するフラグではない。解除後も保持する。手動保存した既存投稿も、いいねから保存すると同じ投稿へ日時を追加する。分類とメモは変更しない。

v1からは移行前にSQLiteバックアップを作り、トランザクション内でliked_atを追加するv2の移行を経てv3へ進む。旧バックアップの復元は原本を読取専用で開き、一時コピーをv3へ変換して検証してから復元する。投稿ID・メモ・取得版を保持する。

## JSON

最上位はformat=x-library、version=4、exported_at、categories、posts。投稿には本人の状態、liked_at、分類ID配列、取得版配列を含む。v1・v2・v3のJSONも取り込める。v1のliked_at、省略されたavatar_url・mediaは空として扱う。

取り込みは追加方式。同じsource/source_idは既存を保ってスキップ。分類の同名・ID衝突は対応表を作り、本人の既存分類を上書きしない。保存庫を完全に同じ状態へ戻す場合はSQLiteバックアップを利用する。

取り込み上限256MB。上限超過は明示停止。書き出しは逐次書き込み。Markdown・HTMLは通常表示本文、JSONは全取得版を含める。

## 通信

host名はjp.local.x_library。UTF-8のJSONの前にlittle-endian uint32のバイト長を付ける。要求はversion=1、id、action、params。応答はid、ok、dataまたはerror。受信上限1MB、応答上限950KB。

Xページからは保存、追加ボタンによる当該投稿の登録／重要切り替え、表示付近の保存状態問い合わせ、選択した分類ボタン設定、一覧を開く操作のみ許可。閲覧・更新・バックアップ・書き出しは拡張自身のページから受け付ける。

任意ファイル読み取り、任意コマンド実行は提供しない。保存先や復元ファイルはPC側の選択画面で本人が指定。起動できる拡張IDをnative manifestで限定する。

1.3.5の `export_as` はformatとfiltersを受け取り、保存先とファイル名はPC側のダイアログで選ぶ。キャンセル時は `cancelled: true`。完了時は従来のexportと同じpath・count・bytes・filenameを返す。従来のexportは旧版との互換のため引き続き利用できる。

## 一時保管と設定

IndexedDB x-library-outbox / requests。operation_idをキーにpost、category_ids、important、liked、queued_atを保持。旧要求のliked省略はfalse。上限1000件・40MB。確定した要求だけ削除する。

chrome.storage.localにはquickCategories、showImportant、showButtons、autoSaveLikes（既定true）、showImages（既定true）、themeを保存。本文とメモの正本をstorage.syncへ置かない。

## v3の画像参照

posts.avatar_urlはプロフィール画像URL（未取得は空文字列）。snapshots.mediaは最大4件の {url,alt,width,height} 配列。URLはHTTPSのpbs.twimg.com/media/に限定し、プロフィール画像はpbs.twimg.com/profile_images/に限定する。URL上限1024文字、代替説明2000文字、寸法は0〜100000の整数。説明は原文を保持し、一覧応答だけ160文字に省略する。画像データそのものは含めない。

本文の通常表示の選び方と画像の選び方を分離。通常の画像表示は、画像情報のある最新の取得版を使う。取得版を指定した詳細ではその版の画像を表示する。画像URLを含む取得版はハッシュに画像情報を含める。既存の画像なし取得版のハッシュは維持する。

v2→v3は移行前のSQLiteバックアップ、トランザクション内でavatar_urlとmediaを追加する。v1はv2経由でv3へ移行する。v1・v2バックアップの復元は原本を読取専用で開き、一時コピーをv3へ移行して検証する。JSONはv1・v2・v3を受け付け、省略された画像情報を空として扱う。

JPEGのダウンロードは拡張の一覧ページで本人が行う。画像の取得・変換・保存はNative Messagingを通さない。ダウンロード画像はブラウザー設定の保存先にあり、SQLiteバックアップ・JSON書き出しには含まれない。

## v4の表示情報

snapshots.context（JSONオブジェクト文字列、既定{}）を追加。video={poster_url}、card={url,title,image_url}、quote={url,text,author,posted_at,media,video?,card?}。引用は1段まで。本文と画像ファイルは混ぜない。引用本文は取得した表示部分、最大20000文字。サイトURL・引用URLは2048文字、タイトル500文字。サムネイルはHTTPSのpbs.twimg.comの既知のmedia・動画表紙・カード画像パスに限定し、第三者サイトを自動訪問しない。

通常表示のcontextは各キーのある最新の取得版から組み立てる。URLだけの再登録で既存情報を消さない。取得版を選んだ場合はその版のcontextを表示。contextのある新取得版だけ内容ハッシュにcontextを加え、旧ハッシュは維持する。引用本文も再生成可能な検索索引に含める。

v3→v4はバックアップ後のトランザクションで列を追加。v1〜v3バックアップは読取専用の原本から一時コピーを作って移行し復元。JSONはv1〜v4対応。一覧の引用本文は400文字、画像説明は80文字に省略するが正本は保持。応答の投稿情報は約750KB内に抑え、実際の返却件数に基づきページ送りする。

quickCategoriesは旧設定の保持用で、Xの分類ボタンは表示しない。重要の非表示設定は引き続き尊重する。X側の追加操作は重要保存・一覧を開く・登録／表示情報更新。

## v4内の本文リンク表示情報（1.3.1）

context.link_items、およびcontext.quote.link_itemsに最大50件の {text,url,start} を保持する。textは表示ラベル（2048文字以内）、urlはHTTP(S)のリンク先（2048文字以内）、startはブラウザーのUTF-16文字列内の開始位置（0〜40000）。認証情報入りURL・他のスキーム・不正な型は拒否する。本文をリンク先へ書き換えず、表示層で対応づける。原文と照合できない位置情報は表示に使わない。

通常本文に付くlink_itemsは通常表示に選んだ取得版から取得し、新しい短い取得版の位置情報を古い全文へ混ぜない。動画・カード・引用のキーごとの保持方針は従来どおり。省略された一覧応答では位置とラベルを原文照合できるものだけリンク化する。一覧向けのリンク情報は最大10件に抑える。旧v4は空として扱い、SQLiteの表・データ形式v4・通信v1を変更しない。JSONには全取得版の対応情報を含む。

## 拡張1.3.3の取り消し（データ形式変更なし）

XページのtoggleSavedはsource_id、kind（save／important）、取得したpostを受け付ける。URLはXのHTTPSオリジンかつsource_idと一致する投稿に限定する。既存のstatuses→get→updateを利用し、revisionが一致したときだけdeleted=trueまたはimportant=falseへ更新する。Xページから汎用host・任意の更新内容は受け付けない。削除状態は既存のdeleted_atで表し、原文・分類・メモ・重要は保持する。

同じ投稿の操作を並行実行しない。先行する一時保管はflushで確定させ、未送信があれば取り消しを止める。取り消し自体は一時保管しない。更新結果はremoved／unimportantと画面上のsaved・importantを返す。未登録なら従来のsaveで登録する。取得情報の更新は取り消し後の再登録で行える。
