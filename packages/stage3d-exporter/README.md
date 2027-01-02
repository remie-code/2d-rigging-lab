# Stage3D Exporter

Unity 2022.3.22f1 の Windows 64-bit 用。新規の Prefab は `StageExporter.Export` の configure で複製側の Transform を役割に割り当てる。指は `StageFingerPaths.FromRig`、袖は `StageFingerPaths.SleevesFromRig` を使う。[各役割と必須の親子関係](../stage3d-format/README.md)を参照。

## 既存の登録データに指と任意の袖を加える

作成元が信頼できる、指と袖の定義がまだないモデルを使う。元のバンドルに対応する骨とウェイトが必要。モデルを再モデリングする処理は含まない。

PowerShell 7、Windows 版 Unity Editor 2022.3.22f1 と有効なライセンス、Unity Package Manager から解決できる Newtonsoft JSON 3.2.1 が必要。初回は Unity のパッケージ取得にネットワークが必要な場合がある。Editor のパスが異なる場合は `-Editor` に Unity.exe の絶対パスを渡す。

元の各衣装フォルダーには `model.stage3d.json` と `avatar.bundle` を置く。次は通常衣装と振袖の制作例。名前の対応は引数にだけ指定し、各 Transform 名はモデル内で一意にする。別のモデルでは役割ごとに実際の骨名を渡す。出力先には元のツリー外にある、アクセス権を制限した既存の作業フォルダーの直下で未使用のパスを指定する。

```powershell
$src = 'C:\models\avatar-player-model'
$work = 'C:\private\export'
$hands=@{}
foreach ($side in 'L','R') {
    foreach ($finger in 'Thumb','Index','Middle','Ring','Little') {
        foreach ($i in 1..3) { $key = "$finger$i.$side"; $hands[$key] = $key }
    }
}
$kimono=$hands.Clone()
foreach ($side in 'L','R') {
    $kimono["Sleeve.$side"]="Sode$($side)_1"
    $kimono["SleeveEnd.$side"]="Sode$($side)_End"
}
$profiles=@{remie=$hands; 'remie-furisode'=$kimono}
$tools = '.\packages\stage3d-exporter\Tools~'
& "$tools\add-bindings.ps1" -SourceRoot $src -Destination "$work\release" -Profiles $profiles
& "$tools\test-add-bindings.ps1" -SourceRoot $src -Reference "$work\release\models" -Destination "$work\check" -Profiles $profiles
```

スクリプトは今回の Format と Exporter のソースを新規プロジェクトに組み込み、元のバンドルの SHA-256 とバインドを確認する。追加した役割の再読込と実体の照合、モデル ID とバンドルの一致を検査し、全衣装が成功した場合だけ `release/models` を公開する。`release/export.log` に実行記録、`release/project` に作業用プロジェクトと入力の複製が残る。失敗時も出力先を再利用せず、別の新規パスで再試行する。検証スクリプトは別のプロジェクトで再作成し、両ファイルのハッシュの再現性、元ファイルの不変性、既存出力・元ツリー内への出力・二重適用の拒否を調べる。

## 通常衣装と振袖に脚だけを追加する

上記と同じ実行環境で、版1の既存の各衣装に `-LegsOnly` を使う。元の指と袖はそのまま残る。以下は両衣装で役割と実際の骨名が一致する例。異なる場合は衣装ごとに右辺の名前を変更する。作業フォルダーは元ツリー外に用意し、出力には未使用のパスを指定する。

```powershell
$src = 'C:\models\avatar-player-model'
$work = 'C:\private\export'
$tools = '.\packages\stage3d-exporter\Tools~'
$legs = @{}
foreach ($role in 'LowerLeg.L','Foot.L','LowerLeg.R','Foot.R') { $legs[$role] = $role }
$profiles = @{remie=$legs; 'remie-furisode'=$legs}
& "$tools\add-bindings.ps1" -LegsOnly -SourceRoot $src -Destination "$work\legs" -Profiles $profiles
& "$tools\test-add-bindings.ps1" -LegsOnly -SourceRoot $src -Reference "$work\legs\models" -Destination "$work\check-legs" -Profiles $profiles
```

`legs/models` の各 `model.stage3d.json` に左右の下腿と足が加わり、骨は計89件になる。バンドルとモデル ID は変わらない。旧版の Player と Stage3D はこの定義を読めないため、隔離検証中は登録先を変更しない。新規の Prefab では configure 内で `model.bones = model.bones.Concat(StageFingerPaths.LegsFromRig(clone.transform, joints)).ToArray()` とする。

## 本人用の切替と復旧

1. 新しい Player と対応する Stage3D を用意する。元の登録フォルダーの場所を控えて残す。古い Stage3D は追加欄のあるモデルを読み込めない。
2. `release/models` の各衣装フォルダーを2ファイル一組で、新しい保存先に保持する。作業プロジェクト、ログ、検証出力は配布に不要。
3. 配信を終了し、このPlayerも含め、すべてのステージで対象衣装から別のモデルに切り替えるなどして、対象衣装の使用を止める。各衣装で既存の「モデルの操作」から「参照先を変更」を選び、対応する新しい `model.stage3d.json` を指定する。同じ ID のまま登録先を切り替えるため、先に新規モデルとして追加しない。
4. 衣装ごとに表示と手の動作を確認する。戻すときは新しい Player で同じ操作を行い、元の各ファイルを選ぶ。旧版の Player に戻す場合も先に参照を戻す。登録ファイルの直接編集や元のモデルの上書きは不要。
