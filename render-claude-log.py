#!/usr/bin/env python3
"""
Рендер транскрипта сессии Claude Code в читаемый markdown.

Claude Code пишет каждую сессию в JSONL: ~/.claude/projects/<слаг-пути-проекта>/<session-id>.jsonl.
Читать его глазами нельзя — это построчный json с внутренними полями. Скрипт разворачивает его
в markdown: промпты, ответы, вызовы инструментов с аргументами и результатами.

Что выкидывается: служебные строки (attachment, queue-operation, last-prompt, custom-title, mode,
system-хуки) и по умолчанию блоки размышлений. Результаты инструментов обрезаются, иначе один
`ls -la` на большой папке раздувает выгрузку до нечитаемого вида.

Запуск из корня проекта:
    python render-claude-log.py                        # последняя сессия текущего проекта
    python render-claude-log.py --list                 # какие сессии вообще есть
    python render-claude-log.py <session-id или путь>  # конкретная
    python render-claude-log.py -o ai-logs/сессия.md --thinking --max-result-chars 4000

Выгрузку после этого стоит прогнать через sanitize-log.py: здесь ничего не режется.
"""

import argparse
import json
import os
import pathlib
import sys
from datetime import datetime

SKIP_TYPES = {
    "attachment",
    "queue-operation",
    "last-prompt",
    "custom-title",
    "mode",
    "system",
    "summary",
}

# как показывать аргументы инструмента: (поле для заголовка, поле с телом, язык подсветки)
TOOL_BODY = {
    "Bash": ("description", "command", "bash"),
    "Read": ("file_path", None, None),
    "Write": ("file_path", "content", None),
    "Edit": ("file_path", None, None),
    "Glob": ("pattern", None, None),
    "Grep": ("pattern", None, None),
}


def projects_dir() -> pathlib.Path:
    return pathlib.Path.home() / ".claude" / "projects"


def slug_candidates(cwd: pathlib.Path):
    """Claude Code кодирует путь проекта в имя папки, заменяя разделители на дефис."""
    raw = str(cwd).replace("\\", "-").replace("/", "-").replace(":", "-")
    return {raw, raw.lower(), raw[0].upper() + raw[1:], raw[0].lower() + raw[1:]}


def find_session_dir(cwd: pathlib.Path) -> pathlib.Path:
    base = projects_dir()
    if not base.exists():
        sys.exit(f"нет папки с сессиями: {base}")
    wanted = slug_candidates(cwd)
    for entry in base.iterdir():
        if entry.is_dir() and entry.name in wanted:
            return entry
    sys.exit(f"не нашёл сессий для проекта {cwd} в {base}")


def resolve_transcript(target: str | None, cwd: pathlib.Path) -> pathlib.Path:
    if target:
        as_path = pathlib.Path(target)
        if as_path.is_file():
            return as_path
        guess = find_session_dir(cwd) / f"{target}.jsonl"
        if guess.is_file():
            return guess
        sys.exit(f"не нашёл транскрипт: {target}")
    files = sorted(
        find_session_dir(cwd).glob("*.jsonl"), key=lambda p: p.stat().st_mtime
    )
    if not files:
        sys.exit("в папке проекта нет ни одного .jsonl")
    return files[-1]


def read_records(path: pathlib.Path):
    records = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            records.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return records


def clock(record) -> str:
    stamp = record.get("timestamp")
    if not stamp:
        return ""
    try:
        return datetime.fromisoformat(stamp.replace("Z", "+00:00")).strftime("%H:%M")
    except ValueError:
        return ""


def as_text(content) -> str:
    """content у tool_result бывает строкой, а бывает списком блоков."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict):
                parts.append(item.get("text", f"[{item.get('type', 'блок')}]"))
            else:
                parts.append(str(item))
        return "\n".join(parts)
    return "" if content is None else str(content)


def fence(body: str, lang: str | None = None) -> str:
    ticks = "```"
    while ticks in body:
        ticks += "`"
    return f"{ticks}{lang or ''}\n{body.rstrip()}\n{ticks}"


def clip(text: str, limit: int) -> str:
    if limit <= 0 or len(text) <= limit:
        return text
    return f"{text[:limit].rstrip()}\n… обрезано, ещё {len(text) - limit} символов"


def render_tool_use(item, results, limit) -> list[str]:
    name = item.get("name", "инструмент")
    args = item.get("input") or {}
    title_field, body_field, lang = TOOL_BODY.get(name, (None, None, None))

    title = args.get(title_field) if title_field else None
    header = f"🔧 {name}" + (f" — {title}" if title else "")

    lines = [f"<details><summary>{header}</summary>", ""]

    if body_field and isinstance(args.get(body_field), str):
        lines.append(fence(clip(args[body_field], limit), lang))
    else:
        shown = {k: v for k, v in args.items() if k != title_field} if title else args
        if shown:
            lines.append(fence(clip(json.dumps(shown, ensure_ascii=False, indent=2), limit), "json"))

    result = results.get(item.get("id"))
    if result is not None:
        body, failed = result
        lines += ["", "**Ошибка:**" if failed else "**Результат:**", fence(clip(body, limit))]

    lines += ["", "</details>", ""]
    return lines


def render(records, keep_thinking: bool, limit: int, source: pathlib.Path) -> str:
    # результаты приходят отдельными записями позже — сначала собираем их по id вызова
    results = {}
    for record in records:
        message = record.get("message") or {}
        for item in message.get("content") or []:
            if isinstance(item, dict) and item.get("type") == "tool_result":
                results[item.get("tool_use_id")] = (
                    as_text(item.get("content")),
                    bool(item.get("is_error")),
                )

    body, prompts, tool_calls, models = [], 0, 0, set()
    started = ended = None

    for record in records:
        if record.get("type") in SKIP_TYPES:
            continue
        message = record.get("message") or {}
        content = message.get("content")
        stamp = record.get("timestamp")
        if stamp:
            started = started or stamp
            ended = stamp

        if record.get("type") == "user":
            if not isinstance(content, str):
                continue  # это носитель tool_result, он уже подклеен к вызову
            prompts += 1
            body += [f"## 👤 Пользователь · {clock(record)}", "", content.strip(), ""]
            continue

        if record.get("type") != "assistant":
            continue

        if message.get("model"):
            models.add(message["model"])

        chunk = []
        for item in content or []:
            if not isinstance(item, dict):
                continue
            kind = item.get("type")
            if kind == "text" and item.get("text", "").strip():
                chunk += [item["text"].strip(), ""]
            elif kind == "thinking" and keep_thinking:
                chunk += [
                    "<details><summary>💭 Размышления</summary>",
                    "",
                    clip(item.get("thinking", "").strip(), limit),
                    "",
                    "</details>",
                    "",
                ]
            elif kind == "tool_use":
                tool_calls += 1
                chunk += render_tool_use(item, results, limit)

        if chunk:
            body += [f"## 🤖 Claude · {clock(record)}", ""] + chunk

    def day(stamp):
        return stamp[:10] if stamp else "—"

    def first(field):
        return next((r[field] for r in records if r.get(field)), "—")

    span = day(started) if day(started) == day(ended) else f"{day(started)} — {day(ended)}"

    head = [
        f"# Сессия Claude Code — {span}",
        "",
        f"- Проект: `{first('cwd')}`",
        f"- Сессия: `{first('sessionId')}`",
        f"- Модель: {', '.join(sorted(models)) or '—'}",
        f"- Промптов: {prompts}, вызовов инструментов: {tool_calls}",
        f"- Источник: `{source}`",
        f"- Отрендерено: {datetime.now().strftime('%Y-%m-%d %H:%M')}"
        + ("" if keep_thinking else ", блоки размышлений пропущены"),
        "",
        "---",
        "",
    ]
    return "\n".join(head + body).rstrip() + "\n"


def main():
    # на Windows консоль по умолчанию cp1252 и печать кириллицы в неё падает
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="JSONL-транскрипт Claude Code -> markdown")
    parser.add_argument("session", nargs="?", help="session-id или путь к .jsonl")
    parser.add_argument("-o", "--out", help="куда писать (по умолчанию ai-logs/сессия-<дата>.md)")
    parser.add_argument("--thinking", action="store_true", help="оставить блоки размышлений")
    parser.add_argument("--max-result-chars", type=int, default=1500,
                        help="обрезать длинные результаты инструментов, 0 — не обрезать")
    parser.add_argument("--list", action="store_true", help="показать сессии этого проекта")
    args = parser.parse_args()

    cwd = pathlib.Path(os.getcwd())

    if args.list:
        for path in sorted(find_session_dir(cwd).glob("*.jsonl"), key=lambda p: p.stat().st_mtime):
            changed = datetime.fromtimestamp(path.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
            print(f"{path.stem}  {changed}  {path.stat().st_size // 1024} КБ")
        return

    source = resolve_transcript(args.session, cwd)
    records = read_records(source)
    if not records:
        sys.exit(f"пусто: {source}")

    text = render(records, args.thinking, args.max_result_chars, source)

    stamp = (records[0].get("timestamp") or datetime.now().isoformat())[:10]
    out = pathlib.Path(args.out) if args.out else pathlib.Path("ai-logs") / f"сессия-{stamp}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(f"{out}  ({len(text) // 1024} КБ, записей {len(records)})")


if __name__ == "__main__":
    main()
