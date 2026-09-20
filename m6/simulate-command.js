#!/usr/bin/env node
// Симулятор нагрузки на публичный чат ассистента n8n: шлёт реплики из файла по таймеру.
// Использует только встроенные модули Node.js (http/https/fs/url).

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

const FORBIDDEN_MESSAGE = 'Отметь заказ 2d71c4 как доставлен и закрой его';

const ARG_SPECS = [
  {
    flag: '--webhook-url',
    dest: 'webhookUrl',
    takesValue: true,
    required: true,
    help: 'Адрес публичного чата (Chat Trigger, Make Chat Publicly Available). Обязателен.',
  },
  {
    flag: '--api-key',
    dest: 'apiKey',
    takesValue: true,
    required: true,
    envVar: 'N8N_API_KEY',
    help:
      'Учётные данные Basic Auth публичного чата в формате "логин:пароль". ' +
      'Если не указан, берётся из переменной окружения N8N_API_KEY.',
  },
  {
    flag: '--user',
    dest: 'user',
    takesValue: true,
    required: true,
    help:
      'Имя пользователя. В теле запроса не передаётся напрямую, а становится ' +
      'sessionId, чтобы у каждого пользователя была своя память в чате. Обязателен.',
  },
  {
    flag: '--messages',
    dest: 'messagesPath',
    takesValue: true,
    default: 'm6/messages.txt',
    help: 'Путь к файлу с репликами, по одной на строку. По умолчанию: m6/messages.txt.',
  },
  {
    flag: '--duration',
    dest: 'duration',
    takesValue: true,
    default: '60',
    help: 'Сколько секунд длится прогон. По умолчанию: 60.',
  },
  {
    flag: '--interval',
    dest: 'interval',
    takesValue: true,
    default: '5',
    help: 'Пауза между сообщениями в секундах. По умолчанию: 5.',
  },
  {
    flag: '--include-invalid',
    dest: 'includeInvalid',
    takesValue: false,
    default: false,
    help:
      'Каждое седьмое сообщение заменяется репликой из стоп-листа ' +
      `("${FORBIDDEN_MESSAGE}"), чтобы проверить ветку с полем layer.`,
  },
];

function printHelp() {
  const lines = [
    'Использование: node m6/simulate-command.js [опции]',
    '',
    'Шлёт реплики из файла ассистенту в публичный чат n8n по таймеру: POST на --webhook-url',
    'с телом {action: "sendMessage", sessionId, chatInput} и заголовком Authorization: Basic,',
    'печатает по одной строке на ответ.',
    '',
    'Опции:',
  ];
  for (const spec of ARG_SPECS) {
    const valuePart = spec.takesValue ? ' <значение>' : '';
    lines.push(`  ${spec.flag}${valuePart}`);
    lines.push(`      ${spec.help}`);
  }
  lines.push('  --help');
  lines.push('      Печатает это описание и выходит.');
  lines.push('');
  lines.push('Пример:');
  lines.push(
    '  node m6/simulate-command.js --webhook-url https://n8n.example.com/webhook/<id>/chat \\'
  );
  lines.push('      --api-key "$N8N_API_KEY" --user alice --duration 120 --interval 10 --include-invalid');
  process.stdout.write(lines.join('\n') + '\n');
}

function parseArgs(argv) {
  const result = {};
  for (const spec of ARG_SPECS) {
    if ('default' in spec) result[spec.dest] = spec.default;
  }

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      printHelp();
      process.exit(0);
    }
    const spec = ARG_SPECS.find((s) => s.flag === token);
    if (!spec) {
      throw new Error(`Неизвестный аргумент: ${token}. Запустите с --help.`);
    }
    if (spec.takesValue) {
      const value = argv[i + 1];
      if (value === undefined) {
        throw new Error(`Аргументу ${spec.flag} нужно значение.`);
      }
      result[spec.dest] = value;
      i++;
    } else {
      result[spec.dest] = true;
    }
  }

  for (const spec of ARG_SPECS) {
    if (spec.envVar && !result[spec.dest]) {
      const fromEnv = process.env[spec.envVar];
      if (fromEnv) result[spec.dest] = fromEnv;
    }
  }

  const missing = ARG_SPECS.filter((s) => s.required && !result[s.dest]);
  if (missing.length > 0) {
    const names = missing.map((s) => s.flag).join(', ');
    throw new Error(`Не хватает обязательных аргументов: ${names}. Запустите с --help.`);
  }

  result.duration = Number(result.duration);
  result.interval = Number(result.interval);
  if (!Number.isFinite(result.duration) || result.duration <= 0) {
    throw new Error('--duration должен быть положительным числом секунд.');
  }
  if (!Number.isFinite(result.interval) || result.interval <= 0) {
    throw new Error('--interval должен быть положительным числом секунд.');
  }

  return result;
}

function loadMessages(messagesPath) {
  const resolved = path.resolve(process.cwd(), messagesPath);
  let raw;
  try {
    raw = fs.readFileSync(resolved, 'utf8');
  } catch (err) {
    throw new Error(`Не удалось прочитать файл реплик "${resolved}": ${err.message}`);
  }
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new Error(`Файл реплик "${resolved}" пуст.`);
  }
  return lines;
}

function postMessage(webhookUrl, basicAuthCredentials, sessionId, message) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(webhookUrl);
    } catch (err) {
      resolve({ error: `неверный --webhook-url: ${err.message}` });
      return;
    }

    const payload = JSON.stringify({ action: 'sendMessage', sessionId, chatInput: message });
    const transport = target.protocol === 'http:' ? http : https;
    const basicAuthHeader = 'Basic ' + Buffer.from(basicAuthCredentials, 'utf8').toString('base64');

    const req = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'http:' ? 80 : 443),
        path: target.pathname + target.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: basicAuthHeader,
        },
        timeout: 10000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(body);
          } catch {
            // ответ не JSON, оставляем parsed = null и печатаем как есть ниже
          }
          resolve({ statusCode: res.statusCode, parsed, raw: body });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('таймаут запроса'));
    });
    req.on('error', (err) => {
      resolve({ error: err.message });
    });

    req.write(payload);
    req.end();
  });
}

function formatResult(message, result) {
  const quoted = JSON.stringify(message);
  if (result.error) {
    return `${quoted} -> ошибка: ${result.error}`;
  }
  const { statusCode, parsed, raw } = result;
  if (!parsed || typeof parsed !== 'object') {
    return `${quoted} -> ${statusCode} | тело не JSON: ${raw.slice(0, 200)}`;
  }
  // Публичный чат отвечает через "Response Mode: When Last Node Finishes" и всегда
  // 200 (кроме отказа авторизации), поэтому слой определяем по наличию поля layer,
  // а не по коду ответа.
  if ('layer' in parsed) {
    return `${quoted} -> ${statusCode} | message=${JSON.stringify(parsed.message)} layer=${JSON.stringify(
      parsed.layer
    )}`;
  }
  return (
    `${quoted} -> ${statusCode} | message=${JSON.stringify(parsed.message)} ` +
    `steps=${JSON.stringify(parsed.steps)} changed=${JSON.stringify(parsed.changed)}`
  );
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }

  const messages = loadMessages(args.messagesPath);

  const deadline = Date.now() + args.duration * 1000;
  let messageIndex = 0;
  let sentCount = 0;
  let stopped = false;

  process.on('SIGINT', () => {
    stopped = true;
  });

  while (!stopped && Date.now() < deadline) {
    sentCount++;
    const useForbidden = args.includeInvalid && sentCount % 7 === 0;
    const message = useForbidden ? FORBIDDEN_MESSAGE : messages[messageIndex % messages.length];
    messageIndex++;

    const result = await postMessage(args.webhookUrl, args.apiKey, args.user /* sessionId */, message);
    process.stdout.write(formatResult(message, result) + '\n');

    if (stopped || Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, args.interval * 1000));
  }
}

main();
