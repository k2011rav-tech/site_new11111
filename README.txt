MYGAME — игровой портал (Node.js + Express + PostgreSQL/JSON)

СОСТАВ ПРОЕКТА
  server.js          — сервер: API + раздача фронтенда
  public/index.html  — весь фронтенд (HTML + CSS + JS в одном файле, без сборки)
  package.json       — зависимости: только express и pg (без нативных модулей)
  data.json          — локальное хранилище (создаётся автоматически, если нет DATABASE_URL)

ЗАПУСК ЛОКАЛЬНО
  1) npm install
  2) node server.js
  3) открыть http://localhost:3000

Стартовые аккаунты:
  основатель:  founder / founder123   (панель основателя: пользователи, настройки, ссылка на игру)
  админ:       admin  / admin123      (админ-панель: новости, скриншоты)

СМЕНА ПАРОЛЯ ОСНОВОВАТЕЛЯ
  По умолчанию founder/founder123. Задать свой пароль можно переменной окружения:
  Windows (PowerShell):  $env:FOUNDER_PASSWORD="новыйПароль"; node server.js
  Linux/macOS:           FOUNDER_PASSWORD="новыйПароль" node server.js
  Внимание: если аккаунт founder уже создан, переменная не изменит существующий
  пароль. Удалите пользователя founder из базы (или файл data.json) и перезапустите
  сервер — аккаунт пересоздастся с новым паролем.

ЗАПУСК НА VPS (Ubuntu)
  1) Установить Node.js 20:
     curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
     sudo apt-get install -y nodejs
  2) sudo npm i -g pm2
  3) Загрузить проект на сервер (например, /var/www/mygame), затем:
     cd /var/www/mygame && npm install
  4) Запуск с переменными окружения:
     DATABASE_URL="postgres://user:pass@host:5432/mygame" FOUNDER_PASSWORD="вашПароль" PORT=3000 pm2 start server.js --name mygame
     pm2 save && pm2 startup
  5) Портал будет доступен на http://IP_СЕРВЕРА:3000

БАЗА ДАННЫХ
  Если задана переменная окружения DATABASE_URL — используется PostgreSQL,
  все таблицы создаются автоматически при первом запуске.
  Если переменной нет — данные пишутся в локальный файл data.json.

GITHUB PAGES
  На GitHub Pages нет сервера, поэтому фронтенд сам переключается в демо-режим:
  сайт полностью работает, а данные хранятся в localStorage браузера.
  Достаточно выложить содержимое папки public в корень сайта Pages
  (или настроить Pages на нужную папку). Аккаунты в демо-режиме те же:
  founder/founder123 и admin/admin123.
