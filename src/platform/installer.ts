import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

// One-line installers served by the platform, e.g. `curl -fsSL <origin>/install.sh | sh`.
// Each script carries this server's origin and the SHA-256 of the extension it serves, installs
// the extension into every VS Code-based editor it finds, then opens the current folder and the
// extension's account link. Every tracking and account choice still happens in the editor's prompts.

const extensionId = 'swamstick911.hacktrail';
let cached: { path: string; mtimeMs: number; size: number; sha256: string } | undefined;

export function extensionDigest(path: string) {
  const stat = statSync(path);
  if (cached?.path !== path || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size)
    cached = {
      path,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    };
  return cached.sha256;
}

function checkedOrigin(origin: string) {
  // The origin is embedded in shell source, so allow only characters a URL origin can contain.
  if (!/^https?:\/\/[A-Za-z0-9.\-:[\]]+$/.test(origin)) throw new Error('Unsafe origin');
  return origin;
}

export function shellInstaller(origin: string, sha256: string | null) {
  origin = checkedOrigin(origin);
  if (!sha256)
    return `#!/bin/sh
echo "HackTrail: this server (${origin}) has no extension package yet." >&2
exit 1
`;
  return `#!/bin/sh
# HackTrail installer for macOS and Linux.
# Usage, from your project folder: curl -fsSL ${origin}/install.sh | sh
# Installs the HackTrail extension into the VS Code-based editors on this computer, then opens
# this folder and the account link in the first one. Nothing else on the computer is changed.
set -eu

main() {
  origin='${origin}'
  expected='${sha256}'
  found=''
  seen=' '

  say() { printf '%s\\n' "$*"; }
  fail() { printf 'HackTrail: %s\\n' "$*" >&2; exit 1; }

  # Editor CLIs on PATH first, then the standard macOS app locations.
  add() {
    [ -x "$1" ] || return 0
    case "$seen" in *" $2 "*) return 0 ;; esac
    seen="$seen$2 "
    found="$found$1|$2|$3
"
  }
  for pair in code:vscode:VS\\ Code code-insiders:vscode-insiders:VS\\ Code\\ Insiders codium:vscodium:VSCodium cursor:cursor:Cursor windsurf:windsurf:Windsurf; do
    name=\${pair%%:*}; rest=\${pair#*:}; scheme=\${rest%%:*}; label=\${rest#*:}
    path=$(command -v "$name" 2>/dev/null || true)
    [ -n "$path" ] && add "$path" "$scheme" "$label"
  done
  for app in /Applications "$HOME/Applications"; do
    add "$app/Visual Studio Code.app/Contents/Resources/app/bin/code" vscode "VS Code"
    add "$app/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code" vscode-insiders "VS Code Insiders"
    add "$app/VSCodium.app/Contents/Resources/app/bin/codium" vscodium VSCodium
    add "$app/Cursor.app/Contents/Resources/app/bin/cursor" cursor Cursor
    add "$app/Windsurf.app/Contents/Resources/app/bin/windsurf" windsurf Windsurf
  done
  [ -n "$found" ] || fail "VS Code was not found. Install it from https://code.visualstudio.com, then run this again."

  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  file="$dir/hacktrail.vsix"
  say "Downloading the HackTrail extension from $origin"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$origin/api/integrations/vscode" -o "$file" || fail "Download failed."
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$file" "$origin/api/integrations/vscode" || fail "Download failed."
  else
    fail "curl or wget is required."
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$file" | cut -d' ' -f1)
  else
    actual=$(shasum -a 256 "$file" | cut -d' ' -f1)
  fi
  [ "$actual" = "$expected" ] || fail "The download did not match its checksum. Try again."

  first=''
  installed=0
  while IFS='|' read -r cli scheme label; do
    [ -n "$cli" ] || continue
    if "$cli" --install-extension "$file" --force >/dev/null 2>&1; then
      say "Installed in $label"
      installed=1
      [ -n "$first" ] || first="$cli|$scheme|$label"
    else
      say "Could not install in $label (it may be too old); skipped"
    fi
  done <<EOF
$found
EOF
  [ "$installed" = 1 ] || fail "The extension could not be installed."

  cli=\${first%%|*}; rest=\${first#*|}; scheme=\${rest%%|*}; label=\${rest#*|}
  link="$scheme://${extensionId}/account?origin=${encodeURIComponent(origin)}"
  if [ "$PWD" = "$HOME" ] || [ "$PWD" = / ]; then
    say ""
    say "Done. Open a project folder in $label and HackTrail will offer to start tracking."
    say "Then connect your account from: $origin/connections"
    return 0
  fi
  say "Opening $(basename "$PWD") in $label"
  "$cli" "$PWD" >/dev/null 2>&1 || true
  sleep 3
  if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then
    open "$link" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$link" >/dev/null 2>&1 || true
  fi
  say ""
  say "Done. In $label, choose what to track, then approve the browser code to connect."
  say "If nothing opened, run HackTrail: Connect Account from the Command Palette."
}

main "$@"
`;
}

export function powerShellInstaller(origin: string, sha256: string | null) {
  origin = checkedOrigin(origin);
  if (!sha256)
    return `Write-Error "HackTrail: this server (${origin}) has no extension package yet."
`;
  return `# HackTrail installer for Windows.
# Usage, from your project folder: irm ${origin}/install.ps1 | iex
# Installs the HackTrail extension into the VS Code-based editors on this computer, then opens
# this folder and the account link in the first one. Nothing else on the computer is changed.
& {
  $ErrorActionPreference = 'Stop'
  $origin = '${origin}'
  $expected = '${sha256}'
  $editors = @(
    @{ Name = 'code'; Scheme = 'vscode'; Label = 'VS Code'; Path = "$env:LOCALAPPDATA\\Programs\\Microsoft VS Code\\bin\\code.cmd" },
    @{ Name = 'code-insiders'; Scheme = 'vscode-insiders'; Label = 'VS Code Insiders'; Path = "$env:LOCALAPPDATA\\Programs\\Microsoft VS Code Insiders\\bin\\code-insiders.cmd" },
    @{ Name = 'codium'; Scheme = 'vscodium'; Label = 'VSCodium'; Path = "$env:LOCALAPPDATA\\Programs\\VSCodium\\bin\\codium.cmd" },
    @{ Name = 'cursor'; Scheme = 'cursor'; Label = 'Cursor'; Path = "$env:LOCALAPPDATA\\Programs\\cursor\\resources\\app\\bin\\cursor.cmd" },
    @{ Name = 'windsurf'; Scheme = 'windsurf'; Label = 'Windsurf'; Path = "$env:LOCALAPPDATA\\Programs\\Windsurf\\bin\\windsurf.cmd" }
  )
  $found = @()
  foreach ($editor in $editors) {
    $command = Get-Command $editor.Name -ErrorAction SilentlyContinue | Select-Object -First 1
    $cli = if ($command) { $command.Source } elseif (Test-Path $editor.Path) { $editor.Path } else { $null }
    if ($cli) { $found += $editor + @{ Cli = $cli } }
  }
  if (-not $found) {
    Write-Host 'HackTrail: VS Code was not found. Install it from https://code.visualstudio.com, then run this again.' -ForegroundColor Red
    return
  }

  $file = Join-Path ([IO.Path]::GetTempPath()) ('hacktrail-' + [guid]::NewGuid() + '.vsix')
  try {
    Write-Host "Downloading the HackTrail extension from $origin"
    Invoke-WebRequest -UseBasicParsing -Uri "$origin/api/integrations/vscode" -OutFile $file
    if ((Get-FileHash -Algorithm SHA256 $file).Hash.ToLower() -ne $expected) {
      Write-Host 'HackTrail: the download did not match its checksum. Try again.' -ForegroundColor Red
      return
    }
    $first = $null
    foreach ($editor in $found) {
      & $editor.Cli --install-extension $file --force *> $null
      if ($LASTEXITCODE -eq 0) {
        Write-Host ('Installed in ' + $editor.Label)
        if (-not $first) { $first = $editor }
      } else {
        Write-Host ('Could not install in ' + $editor.Label + ' (it may be too old); skipped')
      }
    }
  } finally {
    Remove-Item -Force -ErrorAction SilentlyContinue $file
  }
  if (-not $first) {
    Write-Host 'HackTrail: the extension could not be installed.' -ForegroundColor Red
    return
  }

  $here = (Get-Location).Path
  if ($here -eq $HOME -or $here -eq [IO.Path]::GetPathRoot($here)) {
    Write-Host ''
    Write-Host ('Done. Open a project folder in ' + $first.Label + ' and HackTrail will offer to start tracking.')
    Write-Host "Then connect your account from: $origin/connections"
    return
  }
  Write-Host ('Opening ' + (Split-Path -Leaf $here) + ' in ' + $first.Label)
  & $first.Cli $here *> $null
  Start-Sleep -Seconds 3
  Start-Process ($first.Scheme + '://${extensionId}/account?origin=${encodeURIComponent(origin)}')
  Write-Host ''
  Write-Host ('Done. In ' + $first.Label + ', choose what to track, then approve the browser code to connect.')
  Write-Host 'If nothing opened, run HackTrail: Connect Account from the Command Palette.'
}
`;
}
