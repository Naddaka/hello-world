#!/usr/bin/env bash
# Обновляет Zadum на этом Mac: забирает последний код ветки, собирает приложение
# и ставит его в «Программы». Запуск из папки проекта: ./scripts/update-mac.sh
set -euo pipefail

BRANCH="${ZADUM_BRANCH:-claude/elegant-ramanujan-9sojf2}"
APP_NAME="Zadum"
BUNDLE="src-tauri/target/release/bundle/macos/${APP_NAME}.app"
TARGET="/Applications/${APP_NAME}.app"

cd "$(dirname "$0")/.."

echo "→ Беру последний код ветки ${BRANCH}"
git fetch origin "${BRANCH}"
git checkout "${BRANCH}"
git pull --ff-only origin "${BRANCH}"

echo "→ Ставлю зависимости"
npm ci

if ! command -v cargo >/dev/null 2>&1; then
  # Rust ставится в ~/.cargo; подхватываем его, если он уже есть.
  [ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
fi
command -v cargo >/dev/null 2>&1 || { echo "Нет Rust. Установите: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"; exit 1; }

echo "→ Собираю приложение (первый раз долго)"
npm run tauri build -- --bundles app

echo "→ Ставлю в «Программы»"
osascript -e 'tell application "Zadum" to quit' >/dev/null 2>&1 || true
rm -rf "${TARGET}"
cp -R "${BUNDLE}" "${TARGET}"
# Приложение не подписано Apple: снимаем метку карантина, чтобы macOS его открыл.
xattr -dr com.apple.quarantine "${TARGET}" || true

echo "✓ Готово: ${TARGET}"
git log --oneline -1
open "${TARGET}"
