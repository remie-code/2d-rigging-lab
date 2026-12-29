# 統合 B　Stage3D の GPU 待機と手入力

ループ 1 / 1　**合格**（a3da0dc2 の GPU 待機処理と手入力を併合した通常版）

## 設計適合

[StageHost](../../../../../apps/player-3d/Unity/Assets/Stage/Runtime/StageHost.cs) は描画前に送信状態を調べ、顔と手の独立した入力を StageMotion.Tick に渡す。非表示時も描画し、手対応の ready を維持している。送信の完了に時間が掛かっている間も手の ACK は受信スレッドで処理する。送信イベントに渡す顔の連番は隔離版でだけ計測に使う。

[StageSender](../../../../../apps/player-3d/Unity/Assets/Stage/Output/StageSender.cs) と [ネイティブ側](../../../../../apps/player-3d/native/sender.cpp) を照合した。通常送信の GPU 完了確認は初回の短い待機後、描画コールバックごとに再試行する。停止要求後も未完了の転送を確認し、期限内に解放を確認できない場合は成功を返さない。待機の遷移は製品でも取得できる。

## 独立検証

- 外部 B の統合ビルドに含まれる Unity、形式、ネイティブの対象ソース等45件を作業ツリーと照合し、一致した。Unity の通常版ビルドが正常終了し、製品フォルダーの StageSpout.dll は今回のネイティブ出力と同一だった。製品のネイティブ DLL と Assembly-CSharp.dll の SHA-256 は検証ログとも一致した。
- 実 DLL の公開関数を dumpbin で読み、管理側の P/Invoke メタデータと照合した。StageRenderEvent、StageConfigure、StageStatus、StageStopping、StageDiagnostic、StageTakeWaitEvent の6件が一致した。管理側で手の受信、ACK、停止、待機イベントの取得を確認した。
- 製品 DLL には通常名簿の2識別子がある。隔離用・CPU 試験用名簿、計測専用5関数、試験用環境変数、StageEvidence は製品の対象 DLL に含まれなかった。CPU 試験側には個別の名簿識別子があり、通常名簿と分離されていた。
- [ホスト試験](../../../../../apps/player-3d/tests/host/) の成功ログと非表示時の出力記録、[ネイティブ CPU 試験](../../../../../apps/player-3d/native/test.cpp) の4群の成功ログを確認した。長い待機、復帰・停止・失敗の遷移、所有権不一致、登録の競合を含む。[通信試験](../../../../../apps/player-3d/tests/transport/) を独立に再実行し、手と顔の ACK、失効、反転、停止、再接続、既存の拒否33件に合格した。形式の不正入力拒否158件と Exporter・観測等56件も再実行し合格した。

## 裁量・残件

合格範囲は統合ソース、通常版のビルドと DLL、合成通信および既存の回帰試験。ネイティブ CPU 試験は GPU の完了状態を模擬する。独立レビューでは Unity、実機、UDP、Spout 送信を起動していない。統合版の実負荷や配信時の遅延はこの検証から判断できない。修正要求はない。
