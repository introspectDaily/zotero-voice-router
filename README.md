# <img src="src/icon.png" width="28" align="top" alt=""> Zotero Voice Router

Route Zotero's built-in **Read Aloud** through the text-to-speech providers you choose —
instead of spending Zotero's metered Standard/Premium minutes or falling back to the local
system voices.

Independent fork of [Read Aloud BYOK](https://github.com/GeneralPawz/zotero-tts-byok)
(MIT, © GeneralPawz), maintained here for personal use with extra providers added on top.

## Providers

| Provider | Key needed | Notes |
| --- | --- | --- |
| OpenAI-compatible (OpenAI, OpenRouter, Kokoro-FastAPI, local servers…) | yes | the generic route |
| ElevenLabs / Speechify / Azure Speech / Google Gemini | yes | native routes |
| **Xiaomi MiMo** | yes (free tier) | chat-completions route; voices labelled with language & gender |
| **Cloudflare Workers AI** | yes (free 10k Neurons/day) | Aura + MeloTTS, incl. Chinese |
| **Microsoft Edge TTS** | no | via the local proxy in `tools/edge-proxy/` (309 free voices) |
| Custom endpoint | depends | any URL/headers/body template |

Setup for each: [docs/providers.md](docs/providers.md).

## What else it does

https://github.com/user-attachments/assets/c781db31-a620-4a84-a32e-65f8b543f171

Half a minute of it being read by a narrator and two characters. **Unmute the player** —
GitHub starts videos muted.

- **Skip rules**: drop titles, running heads, footnotes, tables, formulas, citations, URLs and
  bracketed asides from the reading — per document or globally
- **Speaking style**: style prompts, inline emotion tags, one voice per character, voices
  alternating through a document that carries no tags
- **Per-document settings**: one document can disagree with the global default
- **Diagnostic log**: every request with its outcome (`byok-tts/` in the data directory)
- Word-and-sentence highlighting, keyboard shortcuts, resume-where-you-stopped — all from the
  underlying Read Aloud, untouched

## Install 🚀

Builds are not published automatically; take an `.xpi` from a release, or build it:

```bash
# from a checkout, on Windows (the upstream build script)
.\build.ps1
# or package src/ yourself: zip its contents with manifest.json at the root
```

Zotero: **Tools → Plugins → ⚙ → Install Plugin From File…**, then restart.

> [!IMPORTANT]
> **Uninstall the old "Read Aloud BYOK" first** if you have it installed — this fork replaces
> it and the two would wrap the same Read Aloud methods twice. Settings carry over: the
> preference prefix is unchanged.

## Configuration

**Edit → Settings → Zotero Voice Router**: pick the provider, paste the key, **Load voices**, then
speak a test phrase before trusting it in the reader.

## Licence

MIT. Forked from Read Aloud BYOK by GeneralPawz; the fork's additions (Xiaomi MiMo, Cloudflare
Workers AI, the Edge TTS proxy, voice language labels) carry the same licence.