# История изменений (Changelog)

Все заметные изменения в **BooruPlane** фиксируются в этом файле.

## [0.1.2](https://github.com/hiez1337/booruplane/compare/v0.1.1...v0.1.2) (2026-12-08)


### Features

* **mobile:** add Android and iOS support with native WebView auth and CI builds ([b2f1ce3](https://github.com/hiez1337/booruplane/commit/b2f1ce3c2cedc11086fa50494eb61b94cf5048ce))
* **reader:** add MangaLib-style reader, Zen mode, volume paging, back stack, and iOS build fix ([6d983fd](https://github.com/hiez1337/booruplane/commit/6d983fdb76313b25374f6dfb109d44f53c4b10ad))
* **reader:** restore desktop layout, fix strips and margins, add Zen peek, collection picker, preload, and iOS build fix ([91656e6](https://github.com/hiez1337/booruplane/commit/91656e66f58731812133aea1a4c1e71bccb28b4f))


### Bug Fixes

* **android:** subclass FileProvider to avoid Tauri manifest merger conflict ([211d2c2](https://github.com/hiez1337/booruplane/commit/211d2c2aea67efd8a7ed407e748e7cbaae56b578))
* **ios:** bump Package.swift swift-tools-version to 5.5 for iOS 15 platform ([c37cba5](https://github.com/hiez1337/booruplane/commit/c37cba5b6c20a15bd8f1dcbe237e5c3930c010f9))
* **ios:** disable WKWebView automatic content insets to remove bottom gap ([5913c3d](https://github.com/hiez1337/booruplane/commit/5913c3d432f5869af1d28a96a1371af0bee6cf91))

## [v0.1.1] — 2026-12-06

### Улучшено
- **Вкладка «Загрузки» (`DownloadsView`)**:
  - Добавлены мини-превью `48×48` для скачанных файлов через `booru-media://` с бейджами формата (`GIF`, `MP4`/`WEBM` и др.) и сохранением `preview_url` в SQLite-таблице `download_history` (с автоматической миграцией существующей базы).
  - Клик по миниатюре открывает пост сразу в `LightboxModal`.
  - Добавлен переход к посту в ленте по кнопке «К посту в ленте» или ссылке `#post_id`: если пост есть в текущей ленте — прокрутка и кратковременная подсветка карточки с возвратом по `Alt+Left`; если нет — догрузка по ID через `get_post_detail`.
- **Документация**:
  - Вычитаны и обновлены русская и английская версии `README.md` и `README.en.md`.

## [v0.1.0] — 2026-12-06

### Добавлено
- **Нативное десктопное ядро (`crates/booru-core` + `src-tauri`)**:
  - Архитектура на базе трейта `BooruAdapter` с полной поддержкой **Rule34.xxx** (поиск по тегам, пагинация, автодополнение, комментарии, заметки, избранное пользователя, синхронизация чёрного списка) и заделами под **Gelbooru** и **Danbooru**.
  - Кастомный протокол `booru-media://` с потоковой поддержкой HTTP `Range`, строгим allowlist CDN-хостов, сохранением query-параметров `?<id>`, настраиваемым узлом **Preferred CDN Location** (`Default`, `Central USA`, `East USA`, `West USA`, `EU`, `API-CDN`) и локальным LRU-кэшем на диске.
  - Изолированное встроенное окно авторизации **WebView2** (`auth-webview`) с трёхуровневой защитой от рекламы, всплывающих окон и сторонних редиректов, автоматическим захватом `api_key`, `user_id` и session cookies.
  - Локальное шифрование секретов (`%APPDATA%\booruplane\secrets.json`) через **Windows DPAPI** (`CryptProtectData`) и строгий **NTFS DACL** только для текущего пользователя.
  - Встроенный **Download Manager** с многопоточной загрузкой, дедупликацией по MD5, сохранением в выбранные папки и индексацией в **SQLite** (`rusqlite` bundled, режим WAL).
  - Поддержка HTTP / HTTPS / SOCKS5 прокси для API, медиа-прокси и загрузок.
- **Интерфейс React 19 + TypeScript + Tailwind CSS v4 (`ui/`)**:
  - Адаптивная виртуализированная **Masonry** и **Grid** лента с плавным вертикальным hover-скроллом длинных стрипов в чётком качестве (`strip=360`) и мгновенным предпросмотром видео при наведении.
  - Полноэкранный **Lightbox** со встроенным **безбордерным VideoPlayer** (покадровая перемотка, A-B петля, регулировка скорости и громкости), режимом чтения комиксов/стрипов (**Reader Mode**) и боковой панелью метаданных, художников, персонажей, тегов и комментариев.
  - Отдельный раздел **«Чёрный список тегов»** (`BlacklistView`) с поиском/фильтрацией, поддержкой одиночных тегов, рейтингов и AND-связок (лимит 100 правил), синхронизацией с аккаунтом и локальным фоллбэком.
  - Мастер первого запуска (**OnboardingModal**, 4 шага) с опцией «Больше не показывать» и повторным запуском из настроек.
  - **Command Palette** (`Ctrl+K`), контекстные меню, коллекции, история просмотров, избранное сайта с пакетным выделением, локализация **RU / EN** и темы **Flat Obsidian Dark / Light / System**.
- **Оптимизация и контроль инвариантов**:
  - Облегчённые парсеры HTML/XML/SHA-256/UTC без тяжёлых внешних крейтов, оптимизированные release-профили (`opt-level = "s"`, `lto = "thin"`, `strip = true`), виртуализация сетки и исключение GPU-мерцания WebView2 (отказ от проблемных DComp-слоёв и `corner-shape`).
  - Скрипт `scripts/check_invariants.mjs` для автоматической проверки паритета enum-типов Rust ↔ TypeScript, Tauri CSP, изоляции capabilities и отсутствия утечек ключей.
