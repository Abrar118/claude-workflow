#!/bin/sh
# Installs this whole setup: my mods and skills, the third-party plugins I use,
# the status line and (if you have none yet) my CLAUDE.md.
# Run from a clone of this repo:  ./install.sh
set -e
cd "$(dirname "$0")"
CLAUDE_DIR="$HOME/.claude"

command -v claude >/dev/null || { echo "Claude Code CLI not found: https://claude.com/claude-code"; exit 1; }

echo "== Marketplaces"
claude plugin marketplace add Abrar118/claude-workflow || true
# An earlier install keeps its old copy of the list until it is updated.
claude plugin marketplace update claude-workflow || true
claude plugin marketplace add anthropics/claude-plugins-official || true
claude plugin marketplace add nextlevelbuilder/ui-ux-pro-max-skill || true

echo "== My mods and skills"
for p in agent-panel assumption-log progress-guard prompt-deck prompt-queue pipelines turn-meter \
         limit-guard safety-guard push-preflight format-on-edit done-check \
         verify-outside-feedback workflow-skills; do
  claude plugin install "$p@claude-workflow" -s user || echo "  ! $p failed"
done

echo "== Third-party plugins"
for p in superpowers frontend-design security-guidance claude-md-management \
         claude-code-setup remember github; do
  claude plugin install "$p@claude-plugins-official" -s user || echo "  ! $p failed"
done
claude plugin install ui-ux-pro-max@ui-ux-pro-max-skill -s user || echo "  ! ui-ux-pro-max failed"

echo "== Uncodixfy skill"
if [ ! -d "$CLAUDE_DIR/skills/uncodixfy" ]; then
  mkdir -p "$CLAUDE_DIR/skills"
  git clone --depth 1 https://github.com/cyxzdev/Uncodixfy.git "$CLAUDE_DIR/skills/uncodixfy"
else
  echo "  already there"
fi
echo "  add the skillOverrides block from settings.example.json to ~/.claude/settings.json so /uncodixfy runs only when you invoke it"

echo "== Status line"
# Git Bash on Windows gets the PowerShell version: it needs no jq and draws the same colors in Windows Terminal.
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) SL=statusline.ps1 ;;
  *) SL=statusline-command.sh ;;
esac
if [ -f "$CLAUDE_DIR/$SL" ]; then
  cp "$CLAUDE_DIR/$SL" "$CLAUDE_DIR/$SL.bak"
  echo "  backed up your old one to $SL.bak"
fi
cp "statusline/$SL" "$CLAUDE_DIR/$SL"
if [ "$SL" = statusline.ps1 ]; then
  echo "  add this to ~/.claude/settings.json:"
  echo "  \"statusLine\": { \"type\": \"command\", \"command\": \"powershell -NoProfile -ExecutionPolicy Bypass -File $(cygpath -m "$CLAUDE_DIR/$SL" 2>/dev/null || echo "$CLAUDE_DIR/$SL")\" }"
else
  echo "  add the statusLine block from settings.example.json to ~/.claude/settings.json (needs jq)"
fi

echo "== CLAUDE.md"
if [ -f "$CLAUDE_DIR/CLAUDE.md" ]; then
  cp CLAUDE.md "$CLAUDE_DIR/CLAUDE.workflow.md"
  echo "  you already have a CLAUDE.md, so mine is at ~/.claude/CLAUDE.workflow.md to merge by hand"
else
  cp CLAUDE.md "$CLAUDE_DIR/CLAUDE.md"
fi

for p in venv-auto debug-on-paste; do
  if claude plugin list 2>/dev/null | grep -q "$p@claude-workflow"; then
    echo "  $p is no longer part of this repo; remove it with: claude plugin uninstall $p@claude-workflow"
  fi
done

echo "Done. Restart Claude Code."
