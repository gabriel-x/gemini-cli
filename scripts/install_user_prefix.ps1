$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
param([string]$Package = "")
$prefix = Join-Path $env:USERPROFILE ".local"
New-Item -ItemType Directory -Path (Join-Path $prefix "bin") -Force | Out-Null
npm config set prefix "$prefix"
$profileDir = Split-Path -Parent $PROFILE
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
Add-Content -Path $PROFILE -Value ('$env:Path = "' + $prefix + '\bin;$env:Path"')
$env:Path = "$prefix\bin;$env:Path"
if ($Package -ne "") { npm i -g "$Package" }
$geminiDir = Join-Path $env:USERPROFILE ".gemini"
New-Item -ItemType Directory -Path $geminiDir -Force | Out-Null
$settings = @'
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
'@
Set-Content -Path (Join-Path $geminiDir "settings.json") -Value $settings -Encoding UTF8
if (Get-Command gemini -ErrorAction SilentlyContinue) { & gemini --version }

