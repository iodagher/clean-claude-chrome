# Clean Claude in Chrome

When Claude Code drives Chrome through the Claude in Chrome extension, three things get in your way:

1. **Its tab groups pile up on your bookmarks bar.** Claude puts each task's tabs in a tab group named after the task ("Fantasy basketball lineup", "RL for philosophical progress", ...). Chrome saves every tab group and, by default, pins each new one to the bookmarks bar, so the bar fills up with Claude's old tasks.
2. **Its tabs open in the window you are working in.** The Claude extension adds each session's tab group to whichever Chrome window you used last, so your tab strip fills with Claude's tabs while you work.
3. **A "Claude started debugging this browser" banner sits on top of every tab** while Claude is working.

This repo fixes all three. Claude keeps full use of Chrome, including your sign-ins and every site; it just works out of sight.

## Setup (Mac, about five minutes)

```bash
gh repo clone iodagher/clean-claude-chrome ~/Documents/clean-claude-chrome
cd ~/Documents/clean-claude-chrome
./mac/setup.sh
```

The script opens the right Chrome or System Settings page for each step and tells you what to click, then checks that all three fixes took. You can re-run the check any time with `./mac/setup.sh check`.

Every step is one that Chrome or macOS only lets the person at the keyboard do (flipping settings, loading an extension, installing a settings profile). If an AI agent is helping you, it can clone the repo, run `./mac/setup.sh check`, and read you the steps below, but you click.

Keep the folder where you cloned it. Chrome runs the extension from that folder.

## What each fix does

### 1. Tab groups stay off the bookmarks bar

In Chrome's settings (search for "tab groups"), turn off two switches:

- **Show tab groups in bookmarks bar**
- **Automatically pin new tab groups created on any device to the bookmarks bar**

Chrome still saves the groups in its Tab groups menu; they just no longer appear on the bar. Turn the switches back on to undo.

### 2. Claude's tabs go to their own minimized window

`extension/` is a small Chrome extension, **Claude Side Window**. When Claude starts a session, the Claude extension creates a tab group holding one blank, background tab. Claude Side Window spots that group the moment it is created and moves it into a separate Chrome window that belongs to Claude. That window is created already minimized, so it never appears on your screen or takes focus. Any further tabs Claude opens in that session go there too. When Claude closes its last tab, the window closes itself a few seconds later, so nothing lingers in your Dock.

- Tab groups you make yourself are never touched: they start from a tab you are using, not from a blank background tab.
- The ChatGPT extension's agent tabs (which Codex uses) are left alone too. They start on `about:blank`, while Claude's start on a New Tab page.
- Claude works normally in the minimized window. Tested: opening pages, screenshots, clicking, typing, scrolling, new tabs and links.
- To watch Claude work, click the extension's orange square in the Chrome toolbar. Click it again to minimize the window.

To install it: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the `extension` folder. To undo, remove it on the same page.

### 3. No "Claude started debugging this browser" banner

Chrome shows that banner whenever an extension controls a tab through Chrome's debugging interface, which is how Claude in Chrome clicks and takes screenshots. Chrome's own source code skips the banner in exactly two cases: when Chrome was started with the launch flag `--silent-debugger-extension-api`, or when the extension was installed by a management policy.

`mac/Hide Claude debugging banner.mobileconfig` uses the policy route. It is a macOS settings profile that tells Chrome to install the Claude extension (the same one from the Chrome Web Store, ID `fcoeoabgfenejglbffodgkkbkcdhcgfn`) by policy. It sets nothing else. This is better than the launch flag for two reasons:

- **Only Claude is exempt.** If any other extension ever starts controlling your tabs this way, Chrome still warns you. That banner is a real security warning, so it is worth keeping for everything else.
- **It is permanent.** The flag only works if Chrome is opened with it every time; opening Chrome from the Dock, a link or after an update drops it.

To install it: open the file, then **System Settings → General → Device Management**, double-click **Chrome: hide Claude's debugging banner**, click **Install**, and enter your Mac password. Then open `chrome://policy` in Chrome and click **Reload policies**.

Side effects:

- Chrome will say **"Managed by your organization"** in its menu and settings.
- While the profile is installed, the Claude extension cannot be removed or turned off from `chrome://extensions`.
- The Claude extension should keep your sign-in, but it may ask you to sign in or reconnect once.
- The policy covers every Chrome on the Mac, including throwaway profiles that scripts or browser test suites start with `--user-data-dir`. Each fresh profile installs the Claude extension within a second or so and opens its claude.ai sign-in tab. If a script or test counts tabs, launch Chrome with `--disable-extensions`.

To undo, remove the profile under **System Settings → General → Device Management**.

## Updating

`git pull` in this folder. The extension checks its own files every few minutes and reloads itself when they change, so there is nothing to click.

## If something looks wrong

- **Claude's tabs still land in your window:** check that Claude Side Window is turned on in `chrome://extensions`. If it is, the Claude extension may have changed how it creates tab groups; tell Ibrahim.
- **The banner still shows:** open `chrome://policy` and check that `ExtensionInstallForcelist` is listed. If it is not, click **Reload policies** or restart Chrome.
- **You use more than one Chrome profile:** the tab-group switches and the extension are per profile, so repeat steps 1 and 2 in each one. The settings profile in step 3 covers all of them.
- **Windows or Linux:** steps 1 and 2 work the same way. Step 3's file is Mac-only; the same `ExtensionInstallForcelist` policy can be set through the registry (Windows) or `/etc/opt/chrome/policies/managed/` (Linux).
