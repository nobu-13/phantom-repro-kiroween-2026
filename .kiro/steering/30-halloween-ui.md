---
inclusion: fileMatch
fileMatchPattern: ["apps/studio/**", "packages/ui/**", "tests/ui/**"]
---
# Phantom Studio
鏡ではなく幻影の分身。中央に幻影、左に参照用コピー、右に判定、下部にEvidence。
背景 #160B26、panel #2B1744、primary #FF8A3D、accent #B58CFF、text #FFF4DF。
本文とコードは不透明で読みやすくする。色だけで判定を伝えない。
空・生成中・不一致・共有不可・中断・再開を正常系と同じ品質で扱う。
UI/CLIは同じ状態契約を読む。生成完了、対応確認、共有承認を一つの成功にしない。
動きは実イベントに連動。偽の百分率、偽成功、無断音声、点滅を使わない。
キーボード、フォーカス、Reduced Motion、文字拡大を検査する。
UI fixtureは合成データと表示し、実測成功率へ混ぜない。準備中はUIコードを実装しない。
