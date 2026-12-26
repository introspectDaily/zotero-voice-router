# zotero-voice-router — 项目规则（Agent 必读）

## 项目定位

- 从 `GeneralPawz/zotero-tts-byok` fork 后改名的**独立项目**，不再上游：PR #1/#2 已关闭，
  `upstream` 远程已移除。上游仓库只作历史参考，不向其提交任何内容
- 插件名 **Zotero Voice Router**，ID `zotero-voice-router@local`
- 仓库 `introspectDaily/zotero-voice-router`，本地目录 `FreeStyle/zotero-voice-router`
- 主分支 `add-xiaomi-mimo`：个人自用主线（Xiaomi MiMo、Cloudflare Workers AI、Edge TTS 代理）
- prefs 前缀 `extensions.zotero.byokTTS.*` **永远不改**：改了用户已配好的 provider 设置就丢了

## 打包与安装（反复踩过的坑，强制流程）

症状：Zotero 报「无法安装插件…它可能无法与该版本的 Zotero 兼容」。

2026-12-26 在 Zotero 10.0.11 上实测到的事实：

1. manifest 版本号必须是纯数字点分；带后缀的（如 `1.16.0.1+xiaomi.1`）直接拒装
2. **所有不带 `update_url` 的包都在安装时被拒**（三次实测：带后缀版、1.99.0.1 版、
   1.0.0 无 update_url 版）；带 update_url 的包（1.15.2 / 1.15.3 / 1.15.4）全部安装成功。
   根因归因还在做 V1/V2 对照二分，**结论明确之前，打包一律保留 update_url**
3. zip 结构必须与官方包一致：manifest.json 为根目录第一个条目、无 BOM、无反斜杠路径、
   deflate 压缩
4. 用户 Zotero 为 10.0.11，manifest 的 `strict_max_version: 10.999.999` 兼容

规则：

- **只用 `python3 scripts/pack-xpi.py [version]` 打包**，禁止手拼 zip 命令。脚本会：
  强制补回 update_url（指向本仓库 main/update.json，文件可以不存在，只影响更新轮询）、
  拒绝非数字版本号
- **图标不展示先查 PNG 可解码性**：2026-12-26 踩过一次——`make-icon.py` 旧版把 4×
  超采样的 384×384 原图直接写进 96×96 的 IHDR，PNG 结构合法但解码必失败，Zotero
  静默不显示图标。脚本现已内置扫描线长度自校验；改图标后必须重跑脚本并目视确认
- 打包后跑完 test/ 下全部套件再交付
- 交付方式：scp 到用户 Mac 的 `/Users/doit/Downloads/APP/插件/`；**不要往用户 Mac 的
  /tmp 放任何文件**（用户明确不喜欢）；提醒用户**先卸载旧插件**
  （`byok-tts@local` / `voice-router@local`）再装新包，否则两个插件重复包裹 Read Aloud 方法

## 凭证与远程机器边界

- Cloudflare Workers AI 凭证只存**本服务器**：`~/.bashrc` 里的 `CF_WORKERS_AI_ACCOUNT_ID`
  与 `CF_WORKERS_AI_TOKEN`（独立命名，不与旧 `CLOUDFLARE_*` 变量冲突；
  `~/.secrets/cloudflare.env` 是另一个账号的旧凭证，别混用）
- **不要往用户 macOS 写任何凭证或环境变量**（用户明确禁止）；往 Mac scp xpi 是允许的
- MeloTTS 已被 Cloudflare 下线（410 Gone）：CF 通道只有英/西 Aura 音色，**没有中文**；
  中文朗读走 MiMo / Edge 代理 / Kokoro

## 测试

- 套件：`check-syntax`、`run-tests`、`check-cast`、`check-docprefs`、`check-l10n`、
  `check-highlight`、`check-pane`、`check-docs`、`check-workflows`、`check-xiaomi`、
  `check-cloudflare`
- `check-docs` 会校验 README 里的视频嵌入（user-attachments 的 URL 必须独占一行）——
  改 README 时别删
- `check-workflows` 校验三个 workflow 都注册了全部测试套件——新增测试套件时要同步
  ci.yml / release.yml / release-dev.yml