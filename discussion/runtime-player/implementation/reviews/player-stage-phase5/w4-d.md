# Wave 4 D　受信と外部連携

**専用受信機と共通クライアントは合格。実プラグインの受信は未達。** [Eの静止・最小化試験](w4-e.md)で本人の送信元切替と解放、相方のBrowserとChannelの継続、本人終了後の進行と切断後の描画復帰を確認。Cockpit本体と実配信は未観測。

[隔離OBS試行](../../../../../experiments/player-stage-phase5/obs/README.md) `3bc19251-9cfc-4762-b3c4-439740ee8141` の初回2Dで、専用受信機とlibobs 33.0.3の指定送信名が一致。原画1080×1280のαを再集計し、透明805,231、中間10,286、不透明566,883画素。対して実プラグインはモード3・4とも135回すべて[全成分ゼロ](../../../../../experiments/player-stage-phase4/verify/obs/run.py)で取得期限を超えた。`session.json` のモジュール全体の初期化結果もfalse。黒白合成、配置、3D、復帰、再起動の比較には進めなかった。

[win-spout 1.9.0の受信処理](https://github.com/Off-World-Live/obs-spout2-plugin/blob/1.9.0/source/win-spout-source.cpp#L83-L140)は名指しでも一覧から一致する送信元を探索する。[両版](w4-a.md)の送信EXE内で、通常の `SpoutSenderNames` と隔離の `RiggingLabPhase2SenderList` を確認。通常の一覧から隔離送信元を発見できないことが今回の結果と整合する。通常送信を通した結果は未観測。W5で送信部だけを通常版にした限定試験を予定し、W4では通常側に登録していない。
