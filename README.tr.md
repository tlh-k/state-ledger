# state-ledger (Türkçe)

**Kodlama ajanları için compaction'a dayanıklı karar defteri.**

Uzun oturumlarda `/compact` çalıştığında doğal dil özeti en kritik bilgileri kaybeder: hangi kararların kesinleştiği, hangi yaklaşımların **neden başarısız olduğu**, nelerin doğrulandığı. `state-ledger` bu bilişsel durumu branch başına küçük ve deterministik bir JSON defterinde tutar. Her compaction'dan sonra defteri en fazla ~800 token'lık kompakt bir blok olarak bağlama geri ekler.

Model, embedding, bulut ya da ek LLM çağrısı yok. Yalnızca yerel dosyalar, 3 MCP aracı ve birkaç kanca var.

## Kurulum

**Claude Code** (skill + kancalar + MCP tek pakette):

```
/plugin marketplace add tlh-k/state-ledger
/plugin install state-ledger@state-ledger
```

**Cursor / Cline / Codex:**

```bash
npx -y github:tlh-k/state-ledger init --client cursor   # veya cline, codex
```

## Nasıl çalışır?

- **Oturum başı ve compaction sonrası:** Defter boş değilse bağlama eklenir. Ekleme her zaman mesaj içeriğine yapılır, sistem istemine dokunulmaz; böylece KV cache korunur.
- **Oturum içi:** Ajan, karar verdiğinde veya bir yaklaşım başarısız olduğunda `ledger_record_event` ile kayıt yapar. 25 araç çağrısı boyunca kayıt yapılmazsa tek satırlık bir hatırlatma eklenir.
- **Yeni görev:** Kullanıcı yeni bir göreve geçtiğinde ajan `kind: "goal"` ve `new_task: true` ile kayıt yapar. Eski defter arşive taşınır.
- **`PreCompact`:** Defter bütçeye göre budanır ve özetleyiciye "defterdekileri özette tekrar etme" talimatı verilir.

Ayrıntılar: [docs/SPEC.md](docs/SPEC.md), [docs/adr/](docs/adr), [docs/GLOSSARY.md](docs/GLOSSARY.md).
