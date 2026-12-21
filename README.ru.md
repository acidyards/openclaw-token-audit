# openclaw-token-audit

[English version](README.md)

**Почему агент OpenClaw тратит токены и упирается в лимиты, когда с ним никто не разговаривает?**

Скрипт только читает и ничего не меняет. Он показывает, сколько холостых вызовов модели происходит в сутки и откуда они берутся:

- **cron-задачи с ходом агента.** Задача раз в минуту даёт 1440 вызовов модели в сутки. Скрипт также помечает задачи, которые много раз подряд падают с ошибкой: часто это rate limit, который задача сама и вызывает;
- **heartbeat.** По умолчанию 48 запусков в сутки на агента, плюс проверка, пуст ли `HEARTBEAT.md`;
- **активность.** Запуски агента за 24 часа и за N дней, разбивка по часам, самые активные сессии (например, Telegram-группа, где каждый пост бота уходит в модель) и сумма токенов.

```bash
node skills/openclaw-token-audit/scripts/token_audit.mjs
node skills/openclaw-token-audit/scripts/token_audit.mjs --json --days 1
```

Для каждой находки указано исправление: `openclaw cron edit <id> --disable`, `cron.enabled false`, `heartbeat.every "0m"`, перенос детерминированной работы в скрипты под launchd или systemd. Если в модель уходят сообщения ботов, помогает плагин [telegram-triggers](https://github.com/acidyards/openclaw-telegram-triggers).

Реальный случай, из которого вырос скрипт: две cron-задачи («watcher» и «runner») каждую минуту запускали ход агента. Они 41 раз подряд упёрлись в rate limit провайдера и мешали настоящим запросам. После замены на скрипт под launchd холостой расход стал нулевым.

## Другие инструменты для OpenClaw

- [openclaw-telegram-triggers](https://github.com/acidyards/openclaw-telegram-triggers): запуск скриптов по сообщениям Telegram-канала и slash-командам без токенов LLM
- [openclaw-browser-maintenance](https://github.com/acidyards/openclaw-browser-maintenance): плановый перезапуск и очистка браузера OpenClaw без срыва задач
- [openclaw-risk-governor](https://github.com/acidyards/openclaw-risk-governor): дневной и недельный лимиты убытка и kill-switch для торговых агентов и агентов ставок
- [openclaw-token-audit](https://github.com/acidyards/openclaw-token-audit): ищет, на что агент тратит токены, когда простаивает
- [openclaw-mac-mini-server](https://github.com/acidyards/openclaw-mac-mini-server): проверка Mac, на котором OpenClaw работает круглосуточно

## Лицензия

MIT-0
