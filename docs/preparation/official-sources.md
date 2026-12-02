# Kiro公式資料の確認記録
確認日: 2026-11-02。手元のIDE版への適合は別途確認する。
仕様説明は一次資料、プロジェクトの停止条件や採用数は本キット独自の方針。

| 資料 | 今回使った確認事項 |
|---|---|
| `https://kiro.dev/docs/steering/` | workspace配置、always/fileMatch/manual、複数パターン |
| `https://kiro.dev/docs/skills/` | SKILL.md、名前とフォルダー一致、必要時参照、IDEの明示起動 |
| `https://kiro.dev/docs/hooks/` | JSONのversion/hooks/trigger/action、timeout、enabled |
| `https://kiro.dev/docs/hooks/types/` | PostFileSave/PostFileCreateのイベント |
| `https://kiro.dev/docs/hooks/actions/` | コマンド終了コードとContextへの出力 |
| `https://kiro.dev/docs/mcp/configuration/` | user/workspace/agentの設定併用 |
| `https://kiro.dev/docs/permissions/` | Workspace Trustと自己設定変更の制限 |
| `https://kiro.dev/docs/kiroignore/` | Agent Ignore Filesへの登録、対応ツールの制約 |
| `https://kiro.dev/docs/sandbox/` | workspace sandbox.json、DEFAULT_BLOCKED、Active/Unavailable、会話は境界外 |

過去のHook形式の説明も残っているため、現行機能ページの定義を採用した。
現行と異なる版で読込に失敗したら、形状の検査だけを通して完了としない。
