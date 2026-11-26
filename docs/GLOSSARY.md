# Glossary / Sözlük

| Term (EN) | Terim (TR) | Meaning |
| --- | --- | --- |
| Ledger | Defter | The per-branch JSON state file (`.state-ledger/<branch>.json`). |
| Record | Kayıt | One entry in a ledger list, with a short id such as `D3`. |
| Kind | Tür | Record type: `goal`, `decision`, `rejected`, `verified`, `file`, `blocker`. |
| Rejected path | Reddedilen yol | An approach that was tried and failed, together with the reason. This is negative knowledge. |
| Handoff | Devir | Pruning the ledger and rendering the block that crosses a compaction boundary. |
| Wire format | Tel formatı | The compact, line-based text the model sees, as opposed to the JSON on disk. |
| Injection | Enjeksiyon | Adding the rendered ledger to the conversation as message content (never the system prompt). |
| Archive | Arşiv | `<branch>.archive.jsonl`: records removed from the ledger, each with a reason (`superseded`, `resolved`, `evicted`, `budget`, `new_task`, `reset`). |
| Supersede | Geçersiz kılma | Replacing a record with a new one of the same kind; the old record goes to the archive. |
| Budget | Bütçe | The 800-token ceiling (estimated as chars/3) for the rendered block. |
| Ghost tokens | Hayalet token | Content that survives compaction even though it is no longer relevant. |
| Fail-open | Fail-open | A hook that errors exits 0 silently instead of interrupting the session. |
| Client | İstemci | An agent host whose hook protocol is spoken: `claude`, `gemini`, `copilot`, `antigravity` (ADR 0011). |
| Pending re-injection | Bekleyen enjeksiyon | A per-session flag set when a client's pre-compaction hook cannot add context; the next injectable event injects the ledger once. |
| Checkpoint | Checkpoint | Antigravity's compaction step. It is detected as a drop in `initialNumSteps` between model calls. |
