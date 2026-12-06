# BooruPlane

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" height="72" alt="Иконка BooruPlane" />

  <p><strong>Нативный клиент для booru-сайтов на Rust + Tauri v2 под Windows: блокирует рекламу при входе, шифрует ключи через DPAPI и проксирует медиа локально.</strong></p>

  <img src="docs/screenshots/workspace.png" width="100%" alt="Рабочее окно BooruPlane (тёмная тема Flat Obsidian Dark, 6 колонок, сортировка по рейтингу, 82 поста)" />

  <br />
  <br />

  [![Скачать](https://img.shields.io/badge/Скачать-Windows_x64_ZIP-1b4ed8?logo=windows11&logoColor=white)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Релиз](https://img.shields.io/github/v/release/hiez1337/booruplane?label=Release&color=346bf1)](https://github.com/hiez1337/booruplane/releases/latest)
  [![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
  [![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
  [![Rust](https://img.shields.io/badge/Rust-Edition_2024-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org/)
  [![Windows CI](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/hiez1337/booruplane/actions/workflows/ci.yml)
  [![Лицензия](https://img.shields.io/badge/License-MIT-555.svg)](LICENSE)

  <br />

  **Русский** · [English](README.en.md) · [История изменений](CHANGELOG.md) · [Безопасность](SECURITY.md) · [Последний релиз](https://github.com/hiez1337/booruplane/releases/latest)
</div>

---

## Обзор проекта

**BooruPlane** — настольное приложение для Windows 10 и Windows 11, которое заменяет перегруженные рекламой вкладки браузера на быструю виртуализированную ленту с локальной базой в SQLite.

> [!NOTE]
> Скриншоты сняты прямо из работающего приложения без общего размытия: скрыты личный ID аккаунта (`ID ••••••`), API-ключи и имя пользователя Windows. Выборочный блюр добавлен только на отдельные карточки в галерее (`favorites.png` и `feed-newest.png`).

- Ядро `BooruAdapter` уже поддерживает **Rule34.xxx** (поиск, автодополнение тегов со счётчиком постов, рейтинги, сортировку, заметки на картинках, комментарии и избранное пользователя), а для **Gelbooru** и **Danbooru** заложены базовые модули.
- Виртуализированные ленты `Masonry` и `Grid` плавно проматывают длинные стрипы при наведении курсора без потери чёткости (`strip=360`), показывают видео-превью по ховеру и убирают рекламу с помощью фильтров анти-промо и анти-ИИ, не загружая лишний HTML и JS.
- Прокси `booru-media://` отдаёт видео по ограниченным HTTP `Range`, маршрутизирует трафик через **Preferred CDN Location** (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) с автоматическим фоллбэком, проверяет хосты по allowlist, не трогает query-параметры `?<id>` и кэширует медиа на диск по LRU.
- В отдельном меню «Чёрный список тегов» можно искать по правилам и добавлять одиночные теги, рейтинги (`rating:*`) или связки (`AND`) до лимита в 100 правил. Счётчик показывает, сколько места занято, правила двусторонне синхронизируются с аккаунтом Rule34.xxx, а без входа работают локально.
- Полноэкранный Lightbox объединяет безбордерный **VideoPlayer** (шаг по кадрам, цикл A-B, скорость и звук), режим вертикального чтения комиксов **Reader Mode** с подгонкой по ширине и компактную панель метаданных.
- Изолированное окно входа WebView2 на трёх уровнях блокирует рекламу, всплывающие окна и сторонние домены. После авторизации оно само забирает `api_key`, `user_id` и cookies и шифрует их в `%APPDATA%\booruplane\secrets.json` через **Windows DPAPI** со строгим **NTFS DACL**.
- Многопоточный загрузчик отсеивает дубликаты по MD5, локальные коллекции и история лежат в SQLite (WAL), поддерживаются HTTP / HTTPS / SOCKS5 прокси, 4-шаговое обучение при первом запуске, языки **RU / EN**, темы **Flat Obsidian Dark / Light / System** и палитра команд `Ctrl+K`.

---

<details>
<summary>Галерея основных разделов и живых скриншотов приложения</summary>

<br />

Живая лента Masonry (6 колонок, сортировка «Новые», фильтр «Quest.», 87 постов; выборочное размытие карточки во 2-й колонке, 1-й ряд; ID скрыт)
![Лента Masonry в BooruPlane с сортировкой Новые](docs/screenshots/feed-newest.png)

Плавный hover-скролл длинных вертикальных стрипов (`tall_image`, 5 колонок, 120 постов, индикатор `СТРИП`, ID скрыт)
![Плавная прокрутка длинных стрипов в BooruPlane](docs/screenshots/tall-strips.png)

Управление чёрным списком тегов, связками AND (лимит 100 правил) и синхронизацией профиля
![Раздел Чёрный список тегов в BooruPlane](docs/screenshots/blacklist.png)

Настройки интерфейса, выбор узла CDN (Preferred CDN Location), прокси и LRU-кэша на диске
![Настройки BooruPlane и выбор Preferred CDN Location](docs/screenshots/settings-cdn.png)

Встроенный безбордерный VideoPlayer в Lightbox со шлейфом навигации по кадрам и тегами
![Безбордерный видеоплеер и панель тегов в Lightbox](docs/screenshots/lightbox-video.png)

Lightbox и структурированная боковая панель метаданных, художников, персонажей, коллекций и комментариев
![Боковая панель метаданных и тегов в Lightbox](docs/screenshots/lightbox-tags.png)

Избранное аккаунта и панель пакетного выделения (скачать выбранные / добавить в коллекцию; выборочное размытие трёх правых карточек, ID скрыт)
![Избранное сайта и пакетные действия в BooruPlane](docs/screenshots/favorites.png)

Многопоточный менеджер загрузок с контролем прогресса и дедупликацией по MD5
![Менеджер загрузок BooruPlane](docs/screenshots/downloads.png)

</details>

<details>
<summary>Скриншоты архитектуры безопасности, авторизации WebView2, DPAPI, онбординга и тем</summary>

<br />

Трёхуровневая архитектура защиты API, прокси booru-media:// и изоляции ключей
![Схема трёхуровневой защиты BooruPlane](docs/screenshots/security-architecture.png)

Изолированное окно авторизации WebView2 без рекламы с автозахватом API-ключа и cookies *(с маскировкой API-ключа)*
![Изолированное окно авторизации WebView2 в BooruPlane](docs/screenshots/auth-webview.png)

Локальное шифрование API-ключа, User ID и cookies через Windows DPAPI + строгий DACL *(с маскировкой ключа, ID и пути)*
![Окно статуса шифрования Windows DPAPI в BooruPlane](docs/screenshots/auth-dpapi.png)

Интерактивный мастер первого запуска (4 шага, опция «Больше не показывать» и повторный вызов из настроек)
![Окно обучения при первом запуске BooruPlane](docs/screenshots/onboarding.png)

Нативная командная палитра (Ctrl+K) для мгновенного перехода к разделам, тегам и действиям
![Командная палитра BooruPlane](docs/screenshots/command-palette.png)

Светлая тема интерфейса (Flat Obsidian Light)
![Светлая тема Flat Obsidian Light в BooruPlane](docs/screenshots/light-theme.png)

</details>

---

## Горячие клавиши

| Контекст | Клавиши | Действие |
| :--- | :--- | :--- |
| **Глобально** | `Ctrl+K` | Открыть / закрыть палитру команд (`CommandPalette`) |
| **Навигация** | `Alt+←` / `Alt+→`, `Mouse4` / `Mouse5` | История переходов назад и вперёд |
| **Интерфейс** | `[` | Свернуть / развернуть боковую панель |
| **Лента и списки** | `Ctrl+Клик`, `Shift+Клик` | Выбрать карточку или диапазон постов для пакетных действий |
| **Lightbox** | `←` / `→` или `A` / `D` *(и `Ctrl+←`/`Ctrl+→` в видео)* | Предыдущий / следующий пост |
| **Lightbox** | `I` / `R` / `F` / `S` / `Esc` | Инфо-панель · Reader Mode · Избранное · Скачать · Закрыть |
| **VideoPlayer** | `Пробел` · `J` / `L` (`←` / `→`) · `↑` / `↓` · `M` | Пауза · Перемотка · Громкость · Выкл. звук |
| **VideoPlayer** | `,` / `.` · `B` | Шаг на 1 кадр назад/вперёд · Цикл A–B |

---

## Архитектура проекта

```text
booruplane/
├── crates/
│   └── booru-core/                 # Чистое доменное ядро на Rust
│       ├── src/adapters/           # Трейт BooruAdapter, Rule34.xxx и заделы Gelbooru/Danbooru
│       ├── src/cache.rs            # Локальный дисковый LRU-кэш превью и видеофрагментов
│       ├── src/db.rs               # Хранилище SQLite (rusqlite bundled, WAL) и история
│       ├── src/download.rs         # Асинхронный менеджер загрузок и дедупликация MD5
│       ├── src/models.rs           # Общие модели, фильтры и enum-типы (паритет с TS)
│       ├── src/secrets.rs          # Windows DPAPI (CryptProtectData) + строгий NTFS DACL
│       ├── src/security.rs         # Allowlist CDN/WebView2 и маршрутизация Preferred CDN
│       └── src/util.rs             # Лёгкие парсеры HTML/XML, SHA-256 и UTC без лишних крейтов
├── src-tauri/                      # Хост Tauri v2 для Windows
│   ├── capabilities/default.json   # Ограничение прав строго окном ["main"]
│   ├── src/login_window.rs         # Изолированное WebView2-окно входа без рекламы
│   ├── src/media_proxy.rs          # Кастомный протокол booru-media:// с Range и strip=360
│   └── tauri.conf.json             # Конфигурация окна, CSP и ресурсов
├── ui/                             # Фронтенд React 19 + TypeScript + Tailwind CSS v4
│   └── src/
│       ├── components/             # MasonryFeed, LightboxModal, VideoPlayer, BlacklistView, ...
│       ├── lib/                    # Виртуализатор masonry, парсер blacklist, темы, URL
│       ├── i18n.ts                 # Полная локализация RU / EN
│       └── store.ts                # Zustand-стор и оркестрация IPC
├── scripts/
│   └── check_invariants.mjs        # Проверка паритета Rust <-> TS, CSP и секретов
└── docs/screenshots/               # Скриншоты интерфейса (ID, ключи и пути скрыты)
```

---

## Быстрый старт и сборка

### Портативный запуск (Windows x64)
1. Скачайте архив `windows-x64` со страницы [последнего релиза](https://github.com/hiez1337/booruplane/releases/latest) и распакуйте `booruplane.exe` в удобную папку.
2. Запустите `booruplane.exe` и пройдите 4 шага знакомства (окно можно отключить или снова открыть в разделе *Настройки*).
3. Чтобы искать по закрытым тегам, загружать избранное и синхронизировать чёрный список, откройте окно входа Rule34.xxx — встроенный WebView2 вырежет рекламу и сам сохранит ключ в зашифрованное хранилище DPAPI.

### Сборка и проверка из исходников
Требования для Windows: **Rust** (stable MSVC + Windows 10/11 SDK), **Node.js 22+**, **pnpm 10+** и **Microsoft Edge WebView2**.

```powershell
# 1. Установка зависимостей фронтенда
pnpm install --frozen-lockfile
pnpm --prefix ui install --frozen-lockfile

# 2. Полная проверка: инварианты Rust<->TS, TypeScript, Clippy (-D warnings), тесты и сборка UI
pnpm verify

# 3. Сборка автономного release-бинарника Windows (target\release\booruplane.exe)
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
```

---

## Безопасность и приватность

- BooruPlane не отправляет телеметрию (`Zero Telemetry`), аналитику и отчёты о сбоях; настройки, история, коллекции и кэш остаются на вашем диске.
- `api_key`, `user_id` и cookies шифруются ключом текущей учётной записи Windows (`%APPDATA%\booruplane\secrets.json`) через DPAPI со строгим NTFS DACL только для владельца.
- Прокси `booru-media://` сверяет целевой хост по allowlist перед запросом в сеть и сохраняет параметры `?<id>`, а окно авторизации блокирует сторонние всплывающие окна и скрипты. Подробная модель угроз описана в [SECURITY.md](SECURITY.md).

---

<div align="center">
  <sub>Распространяется под лицензией <a href="LICENSE">MIT</a> · Создано для Windows 10 и 11</sub>
</div>
