#!/usr/bin/env bash
set -euo pipefail
PREFIX="${HOME}/.local"
mkdir -p "${PREFIX}/bin"
npm config set prefix "${PREFIX}"
echo "export PATH=\"${PREFIX}/bin:\$PATH\"" >> ~/.bashrc
export PATH="${PREFIX}/bin:$PATH"
if [ "${1-}" != "" ]; then
  npm i -g "$1"
fi
mkdir -p ~/.gemini
cat > ~/.gemini/settings.json <<'EOF'
{
  "general": {
    "disableAutoUpdate": true,
    "disableUpdateNag": true,
    "previewFeatures": true
  },
  "security": {
    "auth": {
      "selectedType": "gemini-api-key"
    }
  },
  "context": {
    "fileFiltering": {
      "respectGitIgnore": false
    }
  }
}
EOF
if command -v gemini >/dev/null 2>&1; then
  gemini --version
fi
