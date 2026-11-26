# Compaction Korumalı Bilişsel Durum ve Karar Defteri — Revize Spesifikasyon (v1)

> Bu doküman, orijinal "Teknik Tasarım ve Ürün Spesifikasyonu"nun grill-with-docs incelemesinden sonra
> alınan kararlarla revize edilmiş hâlidir. Her kararın gerekçesi `docs/adr/` altındadır; terimler
> `docs/GLOSSARY.md` içindedir.

## 1. Problem

Uzun kodlama oturumlarında bağlam penceresi dolduğunda istemciler konuşmayı doğal dil ile özetler
(`/compact`). Bu kayıplı özetleme:

- doğrulanmış teknik kararları muğlaklaştırır,
- **denenip başarısız olmuş yolları** (negatif bilgi) atar — ajan aynı hatalı çözümü tekrar dener,
- güncelliğini yitirmiş içeriği ("hayalet token") bağlamda bırakır.

## 2. Çözüm

Deterministik, kural tabanlı, sıfır model eğitimli bir **durum defteri**. Aktif ajan kararlarını,
reddedilen yolları, doğrulanmış gerçekleri, aktif dosyaları ve engelleri katı şemalı küçük bir JSON
dosyasına yazar; defter compaction sınırından kayıpsız geçirilip yeni pencereye kompakt biçimde
enjekte edilir.

İlkeler:

1. **Paragraf yerine yapısal şema.**
2. **Negatif bilgi birinci sınıf veridir** (`rejected`).
3. **Kesin çalışması gereken her şey kancada** (hook), modelin takdirinde değil. SKILL.md / AGENTS.md
   yalnızca *ne zaman ve nasıl* kayıt yapılacağını öğretir.

## 3. Mimari

Tek TypeScript paketi, tek paketlenmiş CLI (`dist/state-ledger.mjs`), ortak çekirdek kütüphane.

| Katman | Teknoloji | Kapsam |
| --- | --- | --- |
| Çekirdek + veri | `state-ledger serve` (stdio MCP) + `.state-ledger/*.json` | Tüm MCP istemcileri |
| Prosedürel yönerge | `skills/state-ledger/SKILL.md`, AGENTS.md / rules bloğu | Claude Code, Cursor, Cline, Codex |
| Otomasyon | `state-ledger hook <event>` (Claude Code plugin kancaları) | Claude Code (v1) |

CLI alt komutları: `serve`, `hook <session-start|pre-compact|post-tool-use>`, `init`, `show`, `reset`.
Kancalar MCP sunucusuyla konuşmaz; aynı dosyaya aynı kilitle doğrudan erişir.

### 3.1 Dağıtım

- **Claude Code:** repo kökü aynı zamanda bir plugin marketplace'idir.
  `/plugin marketplace add tlh-k/state-ledger` → `/plugin install state-ledger@state-ledger`.
  Plugin skill + kancalar + MCP sunucusunu birlikte getirir; kullanıcının `settings.json`'una dokunulmaz.
- **Cursor / Cline / Codex:** `npx -y github:tlh-k/state-ledger init --client <ad>` MCP yapılandırmasını
  ve yönerge bloğunu yazar.
- Plugin'ler git clone ile kurulduğu için paketlenmiş `dist/` repoya commit edilir; CI tazeliğini
  kontrol eder. npm yayını v2'dedir.

## 4. Veri modeli

Konum: `<kök>/.state-ledger/` — kök `git rev-parse --show-toplevel`, git yoksa cwd,
`STATE_LEDGER_ROOT` ile ezilebilir. Her worktree'nin kökü ayrı olduğundan worktree izolasyonu doğaldır.
Dizin içinde `*` içeren bir `.gitignore` bulunur; defter commit'lere girmez.

| Dosya | İçerik |
| --- | --- |
| `<branch>.json` | Aktif defter |
| `<branch>.archive.jsonl` | Arşive taşınan kayıtlar (neden ile) |
| `<branch>.lock` | Yazma kilidi |
| `counters/<session_id>` | PostToolUse hatırlatma sayacı (kilitsiz) |
| `sessions/<session_id>` | O oturuma son enjekte edilen defterin özeti (kilitsiz) |

Branch adı dosya adına çevrilirken `/` → `__`, `[A-Za-z0-9._-]` dışındaki karakterler → `-`.
Detached HEAD → `detached`; git yoksa → `default`.

```jsonc
{
  "meta": { "schema_v": 1, "branch": "main", "updated_at": "ISO-8601",
            "next_id": { "D": 1, "R": 1, "V": 1, "F": 1, "B": 1 } },
  "goal": { "text": "…", "at": "ISO" } | null,
  "decisions":      [{ "id": "D1", "text": "…", "ref": "kapsam?", "at": "ISO" }],
  "rejected":       [{ "id": "R1", "text": "yaklaşım", "reason": "neden", "ref": "?", "at": "ISO" }],
  "verified_facts": [{ "id": "V1", "text": "…", "ref": "src/auth.ts:42?", "at": "ISO" }],
  "active_files":   [{ "id": "F1", "text": "yol", "ref": "odak sembol/satır?", "at": "ISO" }],
  "open_blockers":  [{ "id": "B1", "text": "…", "at": "ISO" }]
}
```

Kimlikler tür başına artan kısa kimliklerdir (`D1`, `R3`…); arşive giden kimlik tekrar kullanılmaz.

### 4.1 Sınırlar

| Alan | Tavan | Aşımda |
| --- | --- | --- |
| `text`, `reason` | 200 karakter | Yazma reddedilir (hata mesajı) |
| `ref` | 120 karakter | Yazma reddedilir |
| `decisions` | 15 | En eski kayıt arşive (`evicted`) |
| `rejected` | 15 | En eski kayıt arşive |
| `verified_facts` | 20 | En eski kayıt arşive |
| `active_files` | 10 | En eski kayıt arşive |
| `open_blockers` | 5 | En eski kayıt arşive |
| Toplam render | 800 token (`karakter / 3` tahmini) | Önce `verified_facts`, sonra `active_files` en eskiden kırpılır. `goal`, `decisions`, `rejected`, `open_blockers` asla kırpılmaz. |

Render sırasında kırpma görünümdedir (kayıtlar silinmez); `prepare_handoff` aynı kırpmayı kalıcı
hâle getirir (arşive `budget` nedeniyle taşır).

## 5. MCP araçları (yalnızca 3)

1. **`ledger_get_state`** (`readOnlyHint`) — kompakt defter bloğunu döner; boşsa `ledger: empty`.
2. **`ledger_record_event`** — parametreler:
   - `kind`: `goal | decision | rejected | verified | file | blocker`
   - `text` (zorunlu, ≤200), `reason` (yalnız `rejected`, zorunlu), `ref` (≤120)
   - `supersedes`: aynı türden eski kaydın kimliği → eski kayıt arşive (`superseded`)
   - `resolves`: bir `B…` kimliği → engel arşive (`resolved`); bu durumda `kind: blocker` ve `text`
     kapanış notudur
   - `new_task: true` (yalnız `goal`) → tüm aktif kayıtlar arşive (`new_task`), defter yeni hedefle başlar
   - `goal` tekildir (eskisinin üzerine yazar); `file` aynı yol için upsert yapar.
   - Yanıt kısa: `ok D3` (+ `archived D1`).
3. **`ledger_prepare_handoff`** — kalıcı budama yapar ve enjekte edilecek bloğu döner.

Kilit zaman aşımında MCP araçları `isError` ile standart `ledger busy` mesajı döner.

## 6. Tel formatı

Diskte JSON; modele satır tabanlı kompakt format. Başlık bölüm başına bir kez yazılır, boş bölümler
atlanır. Alan içindeki `\` → `\\`, `|` → `\|`, satır sonu → `\n` olarak kaçışlanır.

```
<state-ledger branch=main last_write=12m>
goal: Ödeme webhook'unu idempotent yap
decisions id|text|ref
D1|Stripe event.id ile dedupe|src/webhook.ts
rejected id|approach|reason|ref
R1|Redis SETNX|test ortamında Redis yok|
verified id|fact|ref
V1|token doğrulama çalışıyor|src/auth.ts:42
files id|path|focus
F1|src/webhook.ts|handleEvent
blockers id|text
B1|Prod webhook secret'ı kullanıcıdan bekleniyor
</state-ledger>
```

`last_write`, kancası olmayan istemcilerde modelin ne zamandır kayıt yapmadığını görmesini sağlar.

## 7. Yaşam döngüsü (Claude Code)

> Orijinal spesifikasyondaki "%70 doluluğa ulaşınca kanca tetiklenir" varsayımı **kaldırıldı**: Claude
> Code'da bağlam yüzdesine bağlı bir kanca yoktur ve kanca girdilerinde token sayısı bulunmaz.
> Otomatik compaction eşiği istemci ayarıdır (`autoCompactWindow`).

1. **`SessionStart`** (`startup | resume | clear | compact | fork`): defter boş değilse blok
   `hookSpecificOutput.additionalContext` olarak eklenir — **mesaj içeriğine**, sistem istemine değil;
   KV cache ön eki korunur. Oturum ortasında araç listesi değişmez. Yalnızca `resume` tekilleştirilir:
   transcript bloğu zaten içerdiği için defter o oturuma en son enjekte edilenle aynıysa atlanır
   (oturum başına `sessions/<session_id>` özeti, başlık satırı hariç). `startup`, `clear`, `compact`
   ve `fork` her zaman enjekte eder (bağlam boştur; fork'ta üst oturum kimliği bilinmez). Özet
   okunamaz/yazılamazsa veya `session_id` yoksa yine enjekte edilir.
2. **Oturum içi:** ajan SKILL.md'ye göre `ledger_record_event` çağırır. `PostToolUse` kancası,
   son defter yazımından beri `STATE_LEDGER_REMIND_EVERY` (varsayılan 25, `0` = kapalı) araç çağrısı
   geçtiyse akışı kesmeden tek satır hatırlatma ekler ve sayacı sıfırlar. Sayaç ana defterin
   kilidinden bağımsız, oturum başına ayrı küçük bir dosyadadır.
3. **`PreCompact`** (manual + auto): kalıcı budama (`prepare_handoff`) çalışır; stdout ile özetleyiciye
   aktif kayıt kimlikleri listelenip "bunlara kimlikle atıf yap (`see R1`), metinlerini tekrar etme"
   talimatı verilir. Ölçümde blok hiç kopyalanmadı, düz yazıyla tekrar azaldı ama sıfırlanmadı (ADR 0005). Compaction asla
   engellenmez.
4. **`SessionStart` / `compact`:** temizlenmiş defter yeni pencereye enjekte edilir.

`/clear` sonrası defter yine enjekte edilir; SKILL.md, yeni bir göreve geçildiğinde
`goal` + `new_task: true` kullanılmasını açıkça şart koşar.

## 7.1 Diğer istemciler (ADR 0011)

| İstemci | Kurulum | Oturum başı | Compaction sonrası |
| --- | --- | --- | --- |
| Gemini CLI | `init --client gemini` | `SessionStart` | `PreCompress` işaret koyar → sonraki `BeforeAgent` bir kez enjekte eder |
| GitHub Copilot (CLI + VS Code) | `init --client copilot` | `sessionStart` | `preCompact` işaret koyar → sonraki `postToolUse` bir kez enjekte eder |
| Antigravity | plugin (`agy plugin install …`) veya `init --client antigravity` | `SessionStart` (`injectSteps`) | `PreInvocation`'da `initialNumSteps` düşerse bir kez enjekte (çıkarım, en iyi çaba) |
| Cursor / Cline / Codex | `init` | kural dosyası | kural dosyası |

MCP sunucusu, istemci MCP `roots` bildiriyorsa defteri ilk çalışma alanı köküne yazar.

## 8. Hata ve sınır davranışları

| Senaryo | Davranış |
| --- | --- |
| `ledger.json` ayrıştırılamıyor | `<branch>.json.corrupt.<ts>` olarak yedeklenir, boş şema ile devam, tek satır uyarı |
| Eşzamanlı yazma | `wx` ile oluşturulan lock dosyası; 10 sn'den eski kilit bayat sayılıp silinir; en fazla 2 sn beklenir |
| Kilit beklemesi dolar | Kanca: sessizce `exit 0` (fail-open). MCP aracı: `isError` + `ledger busy` |
| Kancada herhangi bir hata | Fail-open: `exit 0`, çıktı yok; oturum asla kesilmez |
| Model aracı çağırmıyor (kancasız istemci) | Yönerge + `last_write` göstergesi; zorunlu durdurma yok |
| Branch / worktree değişimi | Worktree kökü + branch başına dosya |

## 9. Kapsam dışı (değişmedi)

AST/kod iskeletleme, ML/embedding/vektör DB, shell çıktısı sıkıştırma, bulut senkronizasyonu,
ikincil LLM özetleyici çağrısı.

### v2'ye ertelenenler

OpenCode eklentisi (compaction kancası resmi dokümanda yok), npm yayını, CLI sarmalayıcı,
test-başarısızlığı sezgisel hatırlatmaları.
