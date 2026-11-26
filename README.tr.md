# state-ledger

**Kodlama ajanları için compaction'a dayanıklı karar defteri.** · [English](README.md)

## Kısa özet

| Soru | Cevap |
| --- | --- |
| **Neye çözüm?** | Uzun yapay zekâ kodlama oturumlarında bağlam dolunca konuşma özetlenir (`/compact`). Bu özette alınan kararlar bulanıklaşır, **denenip başarısız olan yollar** kaybolur. Ajan da aynı hatalı çözümü tekrar tekrar dener. |
| **Ne yapar?** | Ajanın hedefini, kararlarını, reddettiği yaklaşımları (gerekçesiyle), doğruladığı gerçekleri, odaklandığı dosyaları ve engelleri branch başına küçük bir JSON **defterde** tutar. Her compaction'dan sonra defteri ~800 token'ı geçmeyen kompakt bir blok olarak bağlama geri koyar. |
| **Nasıl kullanılır?** | Kurduktan sonra bir şey yapmanız gerekmez. Ajan karar verdikçe ya da bir yaklaşım başarısız oldukça kendisi kayıt yapar; oturum başında ve compaction sonrasında defter otomatik eklenir. |
| **Nasıl yüklenir?** | Claude Code ve Antigravity için hazır plugin var. Gemini CLI, GitHub Copilot, Cursor, Cline ve Codex için tek bir `npx ... init` komutu yeterli (aşağıda). |
| **Neler içermez?** | Model, embedding, vektör veritabanı, bulut ya da ek LLM çağrısı yok. Her şey yerel dosyalarda tutulur; yalnızca 3 MCP aracı ve birkaç kanca var. |

## Neden gerekli?

Büyük dil modellerinde bağlam penceresi bir disk gibi değil, RAM gibi çalışır. Pencere doldukça istemci konuşmayı serbest metinle özetler. Bu özetler genelde "ne yapıldı" sorusunu korur ama şunları atar:

- "Bunu denedik, şu yüzden olmadı" bilgisi (**negatif bilgi**),
- hangi kararın kesinleştiği ve hangisinin geçersiz kaldığı,
- hangi dosyanın hangi satırında çalışıldığı.

Sonuçta ajan compaction'dan sonra daha önce elenmiş bir çözümü yeniden dener, kararları yeniden tartışır, dosyaları baştan okur. `state-ledger` bu bilgiyi **paragraf yerine yapısal kayıtlar** olarak saklar ve compaction sınırından kayıpsız geçirir.

## Örnek: ajanın gördüğü blok

```
<state-ledger branch=feature/webhook last_write=12m>
goal: Ödeme webhook'unu idempotent yap
decisions id|text|ref
D1|Stripe event.id ile dedupe|src/webhook.ts
rejected id|approach|reason|ref
R1|Redis SETNX|test ortamında Redis yok|
verified id|fact|ref
V1|token doğrulama çalışıyor|src/auth.ts:42
blockers id|text
B1|Prod webhook secret'ı kullanıcıdan bekleniyor
</state-ledger>
```

Ajan bu bloğu görünce `Redis SETNX` yolunu tekrar denemez. Kararı (`D1`) yeniden tartışmaz ve kullanıcıdan beklenen şeyi (`B1`) unutmaz.

## Kurulum

### Claude Code (önerilen: skill, kancalar ve MCP tek pakette)

Claude Code içinde şu iki komutu çalıştırın:

```
/plugin marketplace add tlh-k/state-ledger
/plugin install state-ledger@state-ledger
```

Terminalden de kurabilirsiniz:

```bash
claude plugin marketplace add tlh-k/state-ledger
```

```bash
claude plugin install state-ledger@state-ledger
```

Kontrol etmek için:

```bash
claude plugin details state-ledger@state-ledger
```

Çıktıda 1 skill, 3 kanca (`SessionStart`, `PreCompact`, `PostToolUse`) ve 1 MCP sunucusu görünmelidir. Her oturuma eklenen sabit maliyet yaklaşık 115 token'dır.

Güncellemek için önce marketplace'i, sonra plugin'i güncelleyin:

```bash
claude plugin marketplace update state-ledger
```

```bash
claude plugin update state-ledger@state-ledger
```

Kaldırmak için:

```bash
claude plugin uninstall state-ledger@state-ledger
```

### Cursor

Proje klasöründe:

```bash
npx -y github:tlh-k/state-ledger init --client cursor
```

Bu komut `.cursor/mcp.json` dosyasına MCP sunucusunu ekler; varsa diğer sunucularınıza dokunmaz. Ayrıca `.cursor/rules/state-ledger.mdc` adında, her zaman aktif bir kural dosyası yazar.

### Codex

```bash
npx -y github:tlh-k/state-ledger init --client codex
```

Bu komut `~/.codex/config.toml` dosyasına sunucuyu bir kez ekler. Projedeki `AGENTS.md` dosyasına da işaretli bir kural bloğu yazar; komutu tekrar çalıştırırsanız blok çoğalmaz, güncellenir.

### Cline

```bash
npx -y github:tlh-k/state-ledger init --client cline
```

Bu komut `.clinerules/state-ledger.md` dosyasını yazar ve MCP ayarı için bir JSON parçası basar. O parçayı Cline → MCP Servers → Configure ekranına yapıştırın.

### Antigravity (Gemini ve diğer tüm modellerle)

Antigravity için hazır bir plugin var: kancalar, MCP sunucusu, kural dosyası ve skill bir arada geliyor. Antigravity'de hangi modeli seçerseniz seçin (Gemini, Claude, …) çalışır.

`agy` komutu kuruluysa:

```bash
agy plugin install https://github.com/tlh-k/state-ledger
```

`agy` yoksa, herhangi bir klasörde:

```bash
npx -y github:tlh-k/state-ledger init --client antigravity
```

Bu komut plugin'i `~/.gemini/config/plugins/state-ledger/` klasörüne kurar. Sonra Antigravity'yi yeniden başlatın.

### Gemini CLI

Proje klasöründe:

```bash
npx -y github:tlh-k/state-ledger init --client gemini
```

Bu komut `~/.gemini/settings.json` dosyasına MCP sunucusunu ve 4 kancayı ekler; dosyadaki diğer ayarlarınıza dokunmaz. Projeye de `GEMINI.md` kural bloğunu yazar.

### GitHub Copilot (Copilot CLI ve VS Code ajan modu)

Proje klasöründe:

```bash
npx -y github:tlh-k/state-ledger init --client copilot
```

Bu komut şunları yazar:
- `~/.copilot/mcp-config.json` dosyasına MCP sunucusunu,
- `~/.copilot/hooks/state-ledger.json` dosyasına kancaları,
- projede `.vscode/mcp.json` dosyasına MCP sunucusunu,
- projede `.github/copilot-instructions.md` dosyasına kural bloğunu.

> `init --client gemini|copilot|antigravity` kullanıcı genelindeki ayar dosyalarına yazar (`~/.gemini`, `~/.copilot`); mevcut ayarlarınız korunur, yalnızca `state-ledger` girdisi eklenir veya güncellenir. VS Code'da Copilot kancaları önizleme (preview) aşamasındadır; kancalar çalışmazsa MCP ve kural dosyası yine çalışır. Copilot kancaları Windows için `powershell` komutu da içerir.
>
> Gemini CLI ve Copilot kancaları her araç çağrısında çalıştığı için, `init` paketi `~/.state-ledger/` klasörüne kopyalar ve kancaları oraya yönlendirir. Böylece kancalar hızlı ve internetsiz çalışır. Güncellemek için `init` komutunu tekrar çalıştırın. Projeye yazılan dosyalar taşınabilir `npx` komutunu kullanır, yani commit'lemek güvenlidir.

### Hangi istemcide ne otomatik?

| İstemci | Oturum başında enjeksiyon | Compaction sonrasında |
| --- | --- | --- |
| Claude Code | ✅ | ✅ hemen |
| Gemini CLI | ✅ | ✅ bir sonraki istekte |
| Copilot CLI / VS Code | ✅ | ✅ bir sonraki araç çağrısında |
| Antigravity | ✅ | ⚠️ en iyi çaba: adım sayısı düşünce (checkpoint) yeniden eklenir |
| Cursor / Cline / Codex | yalnızca kural dosyası | yalnızca kural dosyası |

> Gereksinim: Node.js 20 veya üzeri. Kurulum yalnızca yerel dosyalara yazar; hesap, API anahtarı ya da bulut gerektirmez.

## Nasıl çalışır?

| Ne zaman | Ne olur |
| --- | --- |
| Oturum başında | Defter doluysa bağlama eklenir. Ekleme her zaman **mesaj içeriğine** yapılır, sistem istemine dokunulmaz; böylece KV cache bozulmaz. `resume` ile yeniden açılan oturumda, defter değişmediyse tekrar eklenmez; diğer tüm durumlarda (`startup`, `clear`, `compact`, `fork`) eklenir. |
| Çalışırken | Ajan, skill'deki kurallara göre `ledger_record_event` ile kayıt yapar. 25 araç çağrısı boyunca kayıt yapılmazsa tek satırlık, akışı kesmeyen bir hatırlatma gelir. |
| Compaction öncesinde (`PreCompact`) | Defter bütçeye göre budanır. Özetleyiciye aktif kayıt kimlikleri verilir ve bunlara kimlikle atıf yapması, metinlerini tekrarlamaması istenir. Compaction asla engellenmez. |
| Compaction sonrasında | Temizlenmiş defter yeni pencereye eklenir. |
| Yeni bir göreve geçildiğinde | Ajan `kind: "goal"` ve `new_task: true` ile kayıt yapar; eski defter arşive taşınır. |

Kancalar hata durumunda (bozuk dosya, kilit zaman aşımı, geçersiz girdi) sessizce `exit 0` ile çıkar. Defterde bir sorun olsa bile oturumunuz kesilmez.

### MCP araçları (yalnızca 3 tane)

| Araç | Ne yapar |
| --- | --- |
| `ledger_get_state` | Kompakt defter bloğunu döner. |
| `ledger_record_event` | Kayıt ekler. `kind`: `goal`, `decision`, `rejected` (`reason` zorunlu), `verified`, `file`, `blocker`. İsteğe bağlı alanlar: `supersedes` (eski kaydı geçersiz kılar), `resolves` (engeli kapatır), `new_task` (defteri yeni görev için sıfırlar). |
| `ledger_prepare_handoff` | Defteri bütçeye göre kalıcı olarak budar ve bloğu döner. |

### Veriler nerede durur?

- Worktree kökünde, `.state-ledger/` dizininde, branch başına bir dosya olarak: `feature/x` branch'i `feature__x.json` dosyasına yazılır.
- Yanında silinen kayıtları nedenleriyle tutan bir `*.archive.jsonl` dosyası, bir kilit dosyası ve küçük oturum dosyaları bulunur.
- Dizin kendini git'ten hariç tutar, böylece commit'lerinize karışmaz.

### Sınırlar

| Alan | Sınır |
| --- | --- |
| `text`, `reason` | 200 karakter |
| `ref` | 120 karakter |
| Kararlar | 15 |
| Reddedilenler | 15 |
| Doğrulanmış gerçekler | 20 |
| Dosyalar | 10 |
| Engeller | 5 |

Liste dolunca en eski kayıt arşive gider. Blok 800 token'ı aşarsa önce doğrulanmış gerçekler, sonra dosyalar kırpılır. Hedef, kararlar, reddedilenler ve engeller hiçbir zaman kırpılmaz.

### Ayarlar (ortam değişkenleri)

| Değişken | Varsayılan | Anlamı |
| --- | --- | --- |
| `STATE_LEDGER_REMIND_EVERY` | `25` | Kaç araç çağrısında bir hatırlatma yapılacağı (`0` = kapalı) |
| `STATE_LEDGER_ROOT` | worktree kökü | Defterin konumunu değiştirir |
| `STATE_LEDGER_LOCK_WAIT_MS` | `2000` | Kilit için en fazla bekleme süresi |

### Terminal komutları

Proje klasöründe çalıştırılır:

```bash
npx -y github:tlh-k/state-ledger show
```

```bash
npx -y github:tlh-k/state-ledger reset
```

`show` geçerli branch'in defterini gösterir. `reset` defteri arşive taşıyıp temiz başlatır.

## Bilinen sınırlar

- PreCompact talimatı aktif kayıt kimliklerini listeler ve özetleyiciden metinleri tekrarlamak yerine kimlikle atıf yapmasını (`see R1`) ister. Gerçekçi oturumlarda blok hiç kopyalanmadı, ama özet birkaç kaydı yine de düz yazıyla tekrar ediyor: özet başına yaklaşık 4–5 satır (önceden 5–6). Özetleyici istemcinin kendi modeli olduğu için bu tamamen önlenemiyor, yalnızca azaltılıyor.
- Cursor, Cline ve Codex'te kanca yoktur; kayıt, kural dosyasındaki yönergeye dayanır. Blokta görünen `last_write` değeri ajanın ne zamandır kayıt yapmadığını gösterir.
- Antigravity'de compaction kancası olmadığı için yeniden enjeksiyon, adım sayısının düşmesinden çıkarılır; bu davranış Antigravity dokümanında garanti edilmiyor.
- Fork edilen bir oturumda blok bir kez fazladan görünebilir.
- OpenCode desteği, Gemini CLI eklentisi (extension) biçimi ve npm yayını henüz yok.

## Tasarım dokümanları

- [docs/SPEC.md](docs/SPEC.md): revize spesifikasyon (Türkçe)
- [docs/adr/](docs/adr): mimari karar kayıtları
- [docs/GLOSSARY.md](docs/GLOSSARY.md): terimler sözlüğü

## Geliştirme

```bash
npm install
```

```bash
npm run check
```

`npm run check` sırasıyla tip kontrolü, birim testleri, derleme ve derlenmiş paket üzerinde E2E testlerini çalıştırır. `dist/` klasörü repoda tutulur, çünkü Claude Code plugin'leri git clone ile kurulur. CI, `dist/` kaynak koddan geride kalırsa başarısız olur.

## Lisans

MIT
