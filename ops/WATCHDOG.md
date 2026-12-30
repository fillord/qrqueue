# Watchdog

Запускайте на Linux с Python 3, curl, free, df и Docker Compose v2 от пользователя с доступом к Docker и резервным копиям. В файле `/etc/omnibook-watchdog.env` с правами 600 задайте переменные в формате shell.

```sh
WATCHDOG_TELEGRAM_TOKEN='...'
WATCHDOG_TELEGRAM_CHAT_ID='...'
WATCHDOG_HEALTH_URL=https://queue.omni-book.site/api/health
WATCHDOG_BACKUP_DIR=/home/ubuntu/qrqueue/backups
```

Проверьте `ops/watchdog.sh --dry-run`. Этот режим проверяет все пять условий без отправки и записи состояния. Код 1 означает тревогу. В каталоге `WATCHDOG_BACKUP_DIR` скрипт выбирает самый свежий по времени изменения непустой файл среди `*.dump` и `*.sql.gz`. Если таких файлов нет или последняя копия старше 26 часов, срабатывает тревога. Штатные копии db-backup в формате `.sql.gz` учитываются автоматически.

В crontab добавьте строку

```cron
*/2 * * * * set -a && . /etc/omnibook-watchdog.env && /home/ubuntu/qrqueue/ops/watchdog.sh
```

Повтор через 30 минут для каждой проверки. После восстановления отправляется RECOVERY ✅. Временное состояние находится в /tmp/omnibook-watchdog и может сброситься при перезагрузке.
