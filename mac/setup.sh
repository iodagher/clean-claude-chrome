#!/bin/bash
# Walks you through the three Chrome fixes, then checks that each one took.
#
#   ./mac/setup.sh          guided setup (about five minutes)
#   ./mac/setup.sh check    only report what is in place
#
# Every change here is one you make yourself in Chrome or System Settings;
# the script only opens the right page and tells you what to click.

set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
EXTENSION_DIR="$HERE/extension"
PROFILE_FILE="$HERE/mac/Hide Claude debugging banner.mobileconfig"
CHROME_DATA="$HOME/Library/Application Support/Google/Chrome"

check() {
  /usr/bin/python3 -I - "$CHROME_DATA" "$EXTENSION_DIR" <<'PY'
import json, os, sys

chrome_data, extension_dir = sys.argv[1], sys.argv[2]
CLAUDE = "fcoeoabgfenejglbffodgkkbkcdhcgfn"
POLICY_LOCATIONS = {7, 9}   # installed by policy (download or local)

def load(path):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return {}

def pref(prefs, *keys):
    # A profile signed in to a Google account keeps synced settings under
    # "account_values" (Chrome 156); otherwise they sit at the top level.
    for root in (prefs.get("account_values", {}), prefs):
        node = root
        for key in keys:
            node = node.get(key) if isinstance(node, dict) else None
        if node is not None:
            return node
    return None

profiles = [d for d in sorted(os.listdir(chrome_data))
            if d == "Default" or d.startswith("Profile ")] if os.path.isdir(chrome_data) else []
if not profiles:
    print("No Chrome profile found. Is Google Chrome installed and opened at least once?")
    sys.exit(1)

all_ok = True
for name in profiles:
    prefs = load(os.path.join(chrome_data, name, "Preferences"))
    secure = load(os.path.join(chrome_data, name, "Secure Preferences"))
    settings = {**prefs.get("extensions", {}).get("settings", {}),
                **secure.get("extensions", {}).get("settings", {})}
    label = prefs.get("profile", {}).get("name") or name

    claude = settings.get(CLAUDE)
    if not claude:
        print(f"\n{label}: the Claude extension is not installed in this profile; skipping.")
        continue

    groups_ok = (pref(prefs, "bookmark_bar", "show_tab_groups") is False
                 and pref(prefs, "auto_pin_new_tab_groups") is False)
    window_ok = any(os.path.realpath(s.get("path", "")) == os.path.realpath(extension_dir)
                    and s.get("location") == 4 and not s.get("disable_reasons")
                    for s in settings.values())
    banner_ok = claude.get("location") in POLICY_LOCATIONS

    print(f"\n{label}:")
    print(f"  {'✓' if groups_ok else '✗'} 1. Claude's tab groups stay off the bookmarks bar")
    print(f"  {'✓' if window_ok else '✗'} 2. Claude's tabs open in their own minimized window")
    print(f"  {'✓' if banner_ok else '✗'} 3. No \"Claude started debugging this browser\" banner")
    all_ok = all_ok and groups_ok and window_ok and banner_ok

print("\nAll set." if all_ok else "\nSomething above is not in place yet. Chrome can take a few seconds to save a change; run this again if you just made it.")
PY
}

pause() {
  echo
  read -r -p "Press Return when done (or type s and Return to skip): " answer
}

if [ "${1:-}" = "check" ]; then
  check
  exit
fi

cat <<EOF
This sets up three fixes for Claude in Chrome. Each step opens the right page;
you click the switches yourself.

Step 1 of 3: keep Claude's tab groups off your bookmarks bar.
  Chrome's settings page will open, searched for "tab groups".
  Turn OFF both switches:
    - Show tab groups in bookmarks bar
    - Automatically pin new tab groups created on any device to the bookmarks bar
EOF
open -a "Google Chrome" "chrome://settings/?search=tab%20groups"
pause

cat <<EOF

Step 2 of 3: send Claude's tabs to their own minimized window.
  Chrome's extensions page will open.
    a. Turn on "Developer mode" (top right).
    b. Click "Load unpacked".
    c. In the file picker press Cmd-Shift-G, paste with Cmd-V (the folder
       path is on your clipboard now), press Return, then click Select.
  Folder: $EXTENSION_DIR
  Keep this folder where it is: Chrome runs the extension from it.
EOF
printf '%s' "$EXTENSION_DIR" | pbcopy
open -a "Google Chrome" "chrome://extensions"
pause

cat <<EOF

Step 3 of 3: hide the "Claude started debugging this browser" banner.
  macOS will take in a settings profile. Then:
    a. Open System Settings > General > Device Management.
    b. Double-click "Chrome: hide Claude's debugging banner", click Install,
       and enter your Mac password.
    c. Come back here and press Return. Chrome's policy page will open;
       click "Reload policies" there.
EOF
open "$PROFILE_FILE"
pause
open -a "Google Chrome" "chrome://policy"
echo
read -r -p "Press Return after clicking Reload policies: " answer

echo
echo "Checking..."
sleep 2
check
