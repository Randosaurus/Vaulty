<!-- For the AI: replace every <placeholder> at the end of the setup (Blueprint Part 5 E) and remove whatever was deselected in questions 9 to 13. Then delete this line. -->

# Regular check: can I get to my letters?

So that you do not depend on someone else saying "yes", but see it for yourself.

## Once a month (2 minutes, on your own)

1. Open Vaulty and click an **old** letter: does it open and can you read it?
2. **Einstellungen → Backup** (Settings → Backup): is there a backup from last night, without errors?

Both fine: all good. Otherwise: ask your AI.

## Once a year: restore test (about 30 minutes, with your AI)

This is the proof that your letters are still there even if the server and all devices were gone: with nothing but the backup and the paper with your emergency code.

**What you do:**
1. Tell your AI in the Vaulty folder: **"Restore test as described in Docs/YEARLY-CHECK.md"**.
2. Have the paper with the emergency code ready. You type the code **yourself** when the AI asks for it (in a terminal window). It never goes into the chat.
3. At the end, sign in to a **replacement vault** in the browser with your password and the emergency code and open a few letters, including a recent one.
4. Say whether everything is there. Afterwards the AI deletes the test copy.

Last done: <date of the restore test during the setup> (passed). Next: <month and year, one year later>.

---

## For the AI: procedure (as in the restore test of the setup, Blueprint 4.9)

First name the steps, then go through them in order. Never ask for the emergency code, never in the chat, never in files.

1. **Fetch the newest backup.** If port 22 is closed: first ask the user to set the SSH rule in the firewall at <server provider> to accept for a moment (back to drop afterwards). On the server (one SSH session; `<remote>` is the value of `REMOTE` in `server/tresor-backup`, e.g. `ovh:<bucket>`): `rclone lsf <remote> --dirs-only | sort | tail -1` gives `<STAMP>/`. Then `rclone copy <remote>/<STAMP> /root/wh-test/` and fetch it with `scp` into a **new empty folder outside the Vaulty folder**, e.g. `<test folder>/<STAMP>/`. Then delete `/root/wh-test` on the server. (The box is locked, the transfer is not critical.)
2. **Open the box.** In a terminal the user can type into: `cd web; node tools/restore.ts "<folder>"`. The user types the emergency code. Result: `tresor.tar` next to the box.
3. **Unpack:** `tar -xf tresor.tar` in that folder gives `tresor/` (= `pb_data` of that night).
4. **Start the replacement vault:** build the app first (`cd web; npm run build`, it writes to `pb_public`). Then, from the Vaulty folder, with PocketBase <PocketBase version> for this computer: `pocketbase serve --http=127.0.0.1:8095 --dir="<folder>/tresor" --publicDir=pb_public --hooksDir=pb_hooks --migrationsDir=pb_migrations --automigrate=false`. Let the user open `http://localhost:8095`: sign in with the password, then "Mit Notfallcode öffnen" (open with emergency code).
5. **Check with the user:** roughly as many letters as on the server? An old and a new letter open with their pages? Emergency folder there?
6. **Clean up:** stop PocketBase on 8095, delete the whole test folder (`tresor.tar` and `tresor/` have no outer lock: account, titles and deadlines are readable). Tell the user beforehand what gets deleted. Enter the date under "Last done" above.

Notes: the replacement vault sends no emails (no mail access locally) and changes nothing on the real server. If step 2 fails with the right code, that is a serious finding: report it at once, delete nothing; the backups of the last 30 days are locked and stay.
