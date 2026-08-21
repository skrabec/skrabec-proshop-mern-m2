#!/usr/bin/env python3
"""
Санитайзер логов работы с AI-агентом.

Зачем: встроенная редакция инструментов выгрузки режет секреты известных форматов,
но не трогает персональные данные и «человеческие» пароли. Проверено 05.08.2026
на SpecStory 2.6.0: реальные форматы ключей вырезаны, а почта, телефоны, фамилии,
адреса, строки подключения и пароль с низкой случайностью прошли насквозь.

Этот скрипт добивает любой текстовый выгруз одними и теми же правилами: markdown
от SpecStory, HTML от claude-replay, json от dkod. Детерминированный, работает офлайн,
ничего никуда не отправляет.

SpecStory-экспортам дополнительно чистится ИМЯ файла: слаг после таймстемпа собран
из первого промпта до редакции, и секреты из промпта уезжают прямо в имя. Файл
переименовывается в чистый таймстемп («2026-08-05_19-01-00Z.md»).

Третья вещь, которую делает скрипт: СТРОИТ context-report.md — сводку по управлению
контекстным окном. Он читает сырые файлы сессий Claude Code и Codex ТЕКУЩЕГО проекта
(поэтому запускать надо из корня проекта) и пишет рядом с выгрузкой таблицу: сколько
ходов в сессии, пик и финал заполнения окна в токенах, сколько было компактов и каких
(ручной или автоматический, сколько токенов было до и стало после). В отчёте только
числа, ни строки кода или переписки — его можно сдавать при любом NDA.
Отключается флагом --no-context-report.

Запуск:
    python3 sanitize-log.py <файл-или-папка> [ещё файлы...]
    python3 sanitize-log.py session.md --names "ООО Ромашка" "Иванов" --dry-run

По умолчанию переписывает файл на месте, рядом кладёт <имя>.orig до первого запуска.
С --dry-run ничего не пишет, только показывает, что нашлось.
"""

import argparse
import pathlib
import re
import sys

# (имя правила, регулярка, что подставить вместо совпадения)
RULES = [
    # ── секреты ────────────────────────────────────────────────────────────────
    ("aws_key",       r"\b(?:AKIA|ASIA|AROA|ABIA|ACCA)[A-Z0-9]{16}\b", "[AWS_KEY]"),
    ("github_token",  r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b", "[GITHUB_TOKEN]"),
    ("github_pat",    r"\bgithub_pat_[A-Za-z0-9_]{20,}\b", "[GITHUB_TOKEN]"),
    ("anthropic_key", r"\bsk-ant-[A-Za-z0-9_-]{10,}\b", "[API_KEY]"),
    ("openai_key",    r"\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b", "[API_KEY]"),
    ("stripe_key",    r"\bsk_(?:live|test)_[A-Za-z0-9]{10,}\b", "[API_KEY]"),
    ("slack_token",   r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b", "[SLACK_TOKEN]"),
    ("google_key",    r"\bAIza[A-Za-z0-9_-]{35}\b", "[API_KEY]"),
    ("jwt",           r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b", "[JWT]"),
    ("private_key",   r"-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----",
                      "[PRIVATE_KEY]"),
    # Пароль в форме исходного кода или конфига, в кавычках:
    #   DB_PASSWORD = "hunter2", api_key: 'abc', self.token="xyz"
    # Префикс до ключевого слова обязателен к разрешению: без него \b не матчит
    # внутри DB_PASSWORD, и правило молча пропускает самый частый случай.
    ("code_secret",   r"""(?i)[A-Za-z0-9_.\-]*"""
                      r"""(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|"""
                      r"""private[_-]?key|credential|conn[_-]?str)"""
                      r"""[A-Za-z0-9_]*\s*[:=]\s*\\*["'][^"'\n\\]{4,}\\*["']""",
                      "[SECRET_ASSIGNMENT]"),
    # То же без кавычек: DB_PASSWORD=hunter2, export API_TOKEN=abc
    ("env_secret",    r"""(?i)[A-Za-z0-9_.\-]*"""
                      r"""(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|"""
                      r"""private[_-]?key|credential)"""
                      r"""[A-Za-z0-9_]*\s*=\s*[^\s"'\n,;)]{4,}""",
                      "[SECRET_ASSIGNMENT]"),
    # строка подключения с паролем: postgres://user:pass@host
    ("conn_string",   r"(?i)\b[a-z][a-z0-9+.\-]*://[^\s:@/]+:[^\s:@/]+@[^\s/\"']+", "[CONNECTION_STRING]"),
    # Секрет после подписи через двоеточие, без кавычек и без «=»: правила выше такое
    # не ловят. Найдено 21.08 на выгрузке Claude Code: MCP Inspector печатает в лог
    # строку «🔑 Session token: <64 hex>», и она проходила насквозь.
    ("labeled_secret", r"(?i)\b(?:session|auth|access|api|proxy)[ _-]?(?:token|key|secret)\s*:\s*"
                       r"[A-Za-z0-9._\-]{16,}",
                       "[SECRET_ASSIGNMENT]"),
    # Голый длинный hex без подписи. Порог 48 намеренно выше 40: git-хеши коммитов
    # в логе нужны, а секреты такой длины не бывают.
    ("hex_blob",      r"\b[0-9a-f]{48,}\b", "[HEX_SECRET]"),

    # ── персональные данные ────────────────────────────────────────────────────
    ("email",         r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b", "[EMAIL]"),
    # Хвостовой lookahead пропускает точку конца предложения («звони +375 ... 67.»),
    # но по-прежнему отбрасывает десятичные продолжения вида «1.2» и слипшиеся слова.
    ("phone",         r"(?<![\w.])(?:\+?\d{1,3}[ \-]?)?\(?\d{2,4}\)?[ \-]?\d{3}[ \-]?\d{2}[ \-]?\d{2}(?!\w|\.\d)",
                      "[PHONE]"),
    ("passport_by_ru", r"\b\d{4}[ \-]?\d{6}\b", "[DOC_ID]"),
    ("card",          r"\b(?:\d{4}[ \-]?){3}\d{4}\b", "[CARD]"),
    ("iban",          r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b", "[IBAN]"),

    # ── имя пользователя ОС в путях ────────────────────────────────────────────
    # Найдено прогоном 05.08 на живых логах: /Users/<логин> лежал в теле 24 тысячи раз.
    # Логин у людей часто совпадает с фамилией, поэтому это PII, а не косметика.
    ("home_path",     r"(?P<pfx>/(?:Users|home)/)[A-Za-z0-9_.\-]+", r"\g<pfx>[USER]"),
    ("home_path_win", r"(?i)(?P<pfx>[A-Z]:\\Users\\)[A-Za-z0-9_.\-]+", r"\g<pfx>[USER]"),
    # Та же утечка в «свёрнутой» форме путей Claude Code (-Users-логин-…)
    ("home_path_munged", r"(?P<pfx>-Users-)[A-Za-z0-9_.]+(?=-)", r"\g<pfx>[USER]"),

    # ── внутренняя инфраструктура ──────────────────────────────────────────────
    ("internal_host", r"(?i)\bhttps?://[a-z0-9.\-]+\.(?:internal|local|corp|intranet|lan)\b[^\s\"'<>]*",
                      "[INTERNAL_URL]"),
    ("private_ip",    r"\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b",
                      "[PRIVATE_IP]"),
]

# Не трогаем то, что выглядит как секрет, но им не является: заглушки в документации
# и служебные значения вроде TOKEN_TYPE = "bearer".
ALLOWLIST = re.compile(
    r"(?i)\b(?:example|test|fake|dummy|sample|placeholder|your[_-]?key|changeme|xxx+"
    r"|bearer|basic|digest|none|null|true|false|string|number|boolean|required|optional"
    r"|env|process\.env|os\.environ|secret_name|redacted)\b"
    r"|<[^>]{1,40}>|\$\{[^}]{1,40}\}|\{\{[^}]{1,40}\}\}"
)


def sanitize(text, extra_names=()):
    """Возвращает (очищенный текст, {правило: сколько раз сработало})."""
    hits = {}

    for name in extra_names:
        if not name.strip():
            continue
        pattern = re.compile(re.escape(name), re.IGNORECASE)
        text, n = pattern.subn("[NAME]", text)
        if n:
            hits["custom:" + name] = hits.get("custom:" + name, 0) + n

    for rule, pattern, repl in RULES:
        def _sub(m):
            if ALLOWLIST.search(m.group(0)):
                return m.group(0)
            hits[rule] = hits.get(rule, 0) + 1
            return m.expand(repl) if "\\" in repl else repl
        text = re.sub(pattern, _sub, text)

    return text, hits


# SpecStory называет экспорт «<таймстемп>-<слаг первого промпта>.md», и слаг собирается
# ДО редакции: токен или почта из первого сообщения уезжают прямо в имя файла (проверено
# на 2.6.0). Содержимое правится правилами выше, а имя — только переименованием.
SPECSTORY_SLUG = re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}Z?)[-_].+$")


def deslug_target(path):
    """Для SpecStory-экспорта возвращает путь с чистым именем-таймстемпом, иначе None."""
    m = SPECSTORY_SLUG.match(path.stem)
    if not m:
        return None
    return path.with_name(m.group(1) + path.suffix)


# ── context-report: сводка по заполнению контекстного окна ────────────────────
# Числа берутся из сырых файлов сессий (не из выгрузки SpecStory — он метаданные
# выбрасывает): Claude Code кладёт usage от API в каждую assistant-запись и отдельно
# фиксирует каждый компакт, Codex пишет события token_count с учётом reasoning.

def _munge(path):
    return re.sub(r"[^A-Za-z0-9]", "-", str(path))


def _fmt_k(n):
    return f"{round(n / 1000)}K" if n >= 10_000 else str(n)


def _parse_claude_session(fp):
    import json
    turns, compacts, models = [], [], set()
    first_ts = last_ts = None
    prompts = cache_read = prompt_total = 0
    for line in open(fp, encoding="utf-8", errors="replace"):
        try:
            o = json.loads(line)
        except ValueError:
            continue
        ts = o.get("timestamp")
        if ts:
            first_ts = first_ts or ts
            last_ts = ts
        if o.get("compactMetadata"):
            cm = o["compactMetadata"]
            compacts.append((ts or "", cm.get("trigger", "?"),
                             cm.get("preTokens", 0), cm.get("postTokens", 0)))
        if o.get("isSidechain"):
            continue
        m = o.get("message") or {}
        if o.get("type") == "assistant":
            u = m.get("usage") or {}
            ctx = (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                   + u.get("cache_creation_input_tokens", 0))
            if ctx:
                turns.append(ctx)
                cache_read += u.get("cache_read_input_tokens", 0)
                prompt_total += ctx
            if m.get("model"):
                models.add(m["model"])
        elif o.get("type") == "user" and isinstance(m.get("content"), str) and m["content"].strip():
            prompts += 1
    if not turns:
        return None
    return {"start": (first_ts or "")[:16].replace("T", " "), "api_turns": len(turns),
            "prompts": prompts, "peak": max(turns), "final": turns[-1],
            "cache_pct": cache_read * 100 // prompt_total if prompt_total else 0,
            "compacts": compacts, "models": models}


def _codex_sessions(project_root):
    base = pathlib.Path.home() / ".codex" / "sessions"
    found = []
    if not base.is_dir():
        return found
    needle_a = f'"cwd": "{project_root}"'
    needle_b = f'"cwd":"{project_root}"'
    for fp in base.rglob("*.jsonl"):
        try:
            with open(fp, encoding="utf-8", errors="replace") as f:
                head = "".join(next(f, "") for _ in range(6))
        except OSError:
            continue
        if needle_a in head or needle_b in head:
            found.append(fp)
    return sorted(found)


def _parse_codex_session(fp):
    import json
    last_usage = None
    first_ts = None
    for line in open(fp, encoding="utf-8", errors="replace"):
        if first_ts is None and '"timestamp"' in line:
            mts = re.search(r'"timestamp":\s*"([^"]{16})', line)
            if mts:
                first_ts = mts.group(1).replace("T", " ")
        if '"token_count"' not in line:
            continue
        try:
            o = json.loads(line)
        except ValueError:
            continue
        info = ((o.get("payload") or {}).get("info") or {})
        if info.get("total_token_usage"):
            last_usage = info["total_token_usage"]
    if not last_usage:
        return None
    return {"start": first_ts or "", "usage": last_usage}


def build_context_report(project_root, out_path):
    """Возвращает текст-резюме для консоли либо None, если сессий не нашлось."""
    claude_dir = pathlib.Path.home() / ".claude" / "projects" / _munge(project_root)
    sessions = []
    for fp in sorted(claude_dir.glob("*.jsonl")) if claude_dir.is_dir() else []:
        s = _parse_claude_session(fp)
        if s:
            s["id"] = fp.stem[:8]
            sessions.append(s)
    sessions.sort(key=lambda s: s["start"])
    codex = []
    for fp in _codex_sessions(project_root):
        s = _parse_codex_session(fp)
        if s:
            codex.append(s)
    if not sessions and not codex:
        return None

    window = 200_000
    over = any(s["peak"] > window for s in sessions)
    if over:
        window = 1_000_000

    lines = [
        "# Context report — управление контекстным окном",
        "",
        f"Проект: `{pathlib.Path(project_root).name}`. Сессий Claude Code: {len(sessions)}, "
        f"сессий Codex: {len(codex)}. Отчёт собран sanitize-log.py из сырых файлов сессий; "
        "внутри только числа, содержимого переписки нет.",
        "",
        f"Окно для процентов: {_fmt_k(window)} токенов"
        + (" (пик превысил 200K, значит сессии шли в расширенном окне)." if over else "."),
        "",
    ]
    if sessions:
        lines += [
            "## Claude Code",
            "",
            "| Начало | Сессия | Ходов API | Промптов | Пик окна | Финал | Кэш-хиты | Компакты |",
            "|---|---|---|---|---|---|---|---|",
        ]
        for s in sessions:
            comp = "нет"
            if s["compacts"]:
                comp = "; ".join(
                    f"{trig}: {_fmt_k(pre)}→{_fmt_k(post)}"
                    for _, trig, pre, post in s["compacts"])
            lines.append(
                f"| {s['start']} | {s['id']} | {s['api_turns']} | {s['prompts']} "
                f"| {_fmt_k(s['peak'])} ({s['peak'] * 100 // window}%) "
                f"| {_fmt_k(s['final'])} ({s['final'] * 100 // window}%) "
                f"| {s['cache_pct']}% | {comp} |")
        n_comp = sum(len(s["compacts"]) for s in sessions)
        lines += ["", f"Итого компактов: {n_comp} "
                      f"(ручных: {sum(1 for s in sessions for c in s['compacts'] if c[1] == 'manual')}, "
                      f"автоматических: {sum(1 for s in sessions for c in s['compacts'] if c[1] == 'auto')}).", ""]
    if codex:
        lines += [
            "## Codex",
            "",
            "| Начало | Токенов всего | Вход | Кэш | Выход | Из них reasoning |",
            "|---|---|---|---|---|---|",
        ]
        for s in codex:
            u = s["usage"]
            lines.append(
                f"| {s['start']} | {_fmt_k(u.get('total_tokens', 0))} "
                f"| {_fmt_k(u.get('input_tokens', 0))} | {_fmt_k(u.get('cached_input_tokens', 0))} "
                f"| {_fmt_k(u.get('output_tokens', 0))} | {_fmt_k(u.get('reasoning_output_tokens', 0))} |")
        lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")
    return f"context-report: {len(sessions)} сессий Claude Code, {len(codex)} Codex → {out_path}"


def iter_files(targets):
    exts = {".md", ".html", ".htm", ".json", ".jsonl", ".txt"}
    for t in targets:
        p = pathlib.Path(t)
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file() and f.suffix.lower() in exts and not f.name.endswith(".orig"):
                    yield f
        elif p.is_file():
            yield p
        else:
            print(f"  пропуск, не найдено: {t}", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description="Вычистить секреты и персональные данные из выгрузки лога")
    ap.add_argument("targets", nargs="+", help="файлы или папки")
    ap.add_argument("--names", nargs="*", default=[],
                    help="свои названия и фамилии, которые регуляркой не поймать")
    ap.add_argument("--dry-run", action="store_true", help="ничего не писать, только показать")
    ap.add_argument("--no-context-report", action="store_true",
                    help="не строить context-report.md по сырым сессиям проекта")
    args = ap.parse_args()

    total = {}
    changed = 0
    files = list(iter_files(args.targets))
    if not files:
        print("Файлов не найдено.")
        return 1

    for f in files:
        try:
            raw = f.read_text(encoding="utf-8", errors="replace")
        except Exception as e:
            print(f"  ошибка чтения {f}: {e}", file=sys.stderr)
            continue

        clean, hits = sanitize(raw, args.names)
        target = deslug_target(f)
        if not hits and target is None:
            print(f"  чисто    {f}")
            continue

        changed += 1
        lines = []
        if hits:
            lines.append(", ".join(f"{k}×{v}" for k, v in sorted(hits.items())))
        if target is not None:
            lines.append(f"имя файла → {target.name} (слаг из промпта, в нём бывают секреты)")
        print(f"  ОЧИЩЕНО  {f}\n           " + "\n           ".join(lines))
        for k, v in hits.items():
            total[k] = total.get(k, 0) + v

        if not args.dry_run:
            out = target if target is not None else f
            backup = out.with_suffix(out.suffix + ".orig")
            if not backup.exists():
                backup.write_text(raw, encoding="utf-8")
            out.write_text(clean, encoding="utf-8")
            if target is not None and f != out and f.exists():
                f.unlink()  # слаг-имя с утечкой не оставляем даже пустым

    print(f"\nФайлов просмотрено: {len(files)}, изменено: {changed}")
    if total:
        print("Итого срабатываний: " + ", ".join(f"{k}×{v}" for k, v in sorted(total.items())))
    if args.dry_run:
        print("Режим --dry-run: файлы не тронуты, context-report не строился.")
    else:
        print("Оригиналы сохранены рядом с суффиксом .orig — их НЕ коммитить, добавь в .gitignore.")
        if not args.no_context_report:
            report_dir = next((pathlib.Path(t) for t in args.targets if pathlib.Path(t).is_dir()),
                              files[0].parent)
            summary = build_context_report(pathlib.Path.cwd(), report_dir / "context-report.md")
            if summary:
                print(summary)
            else:
                print("context-report: сырых сессий Claude Code/Codex для этой папки не нашлось — "
                      "запускай скрипт из корня проекта, в котором работал агент.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
