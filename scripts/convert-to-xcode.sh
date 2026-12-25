#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if ! xcrun --find safari-web-extension-converter >/dev/null 2>&1; then
  echo "Error: Xcode / safari-web-extension-converter not found." >&2
  echo "Install Xcode from the App Store and run:" >&2
  echo "  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer" >&2
  exit 1
fi

cd "${PROJECT_DIR}"
if [[ ! -f "dist/manifest.json" ]]; then
  echo "dist/ not found; building first..."
  npm run build
fi

xcrun safari-web-extension-converter "${PROJECT_DIR}/dist" \
  --project-location "${PROJECT_DIR}/xcode" \
  --app-name "Defect Studio" \
  --bundle-identifier com.local.defect-studio \
  --macos-only \
  --no-open

echo "Xcode project created at ${PROJECT_DIR}/xcode"
