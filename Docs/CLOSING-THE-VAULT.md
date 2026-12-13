<!-- For the AI: replace every <placeholder> at the end of the setup (Blueprint Part 5 E) and remove whatever was deselected in questions 9 to 13. Then delete this line. -->

# Dissolving the vault

Guide for the case that the vault is to go for good. There is deliberately no self-destruct button (reasons in `Docs/BLUEPRINT.md`, question 14).

## Make it unreadable at once (emergency)

Everything in the vault and in the backups is locked with the key. Once the key is gone, everything is just scrambled data:

1. Destroy the paper with the emergency code.
2. On every device delete the passkey for `<address of the app>` (iPhone: Apple Passwords, PC: Windows Settings → Accounts → Passkeys).

After that nobody can open letters any more, not even from the backups. Only the titles and deadlines of the letters on the server stay readable, and only for someone with access to the server, or with the password plus expert knowledge.

## Take it down calmly (no longer wanted)

The order matters, above all step 2.

1. **Keep what you want to keep:** open important letters in the app and download them.
2. **Turn off the dead man's switch** (App → Einstellungen → Notfallmappe). Otherwise the emergency folder goes to the trusted people after 88 days without opening the app, as long as the server is still running. Turn off deadline reminders and the mail import as well.
3. **Tell the trusted people** that no emergency folder will come any more.
4. **Make it unreadable** as above (destroy the paper, delete the passkeys).
5. **<server provider>:** cancel the server (<contract term>, see the customer panel for the end date). If you do not want to wait until the end of the term, let your AI delete `/opt/tresor/pb_data` via SSH beforehand.
6. **healthchecks.io:** delete the check "<name of the check>". Otherwise an alarm email comes as soon as the server falls silent.
7. **<backup provider>:** no new backups are made once the server is gone. The existing ones are locked for 30 days and disappear by the cleanup rule after 32 days at the latest. Then delete the bucket `<bucket>` and the S3 user `<S3 user>`, and close the project.
8. **<domain and mail provider>:** cancel the package with the domain `<domain>` and the mailbox `<mailbox address>`.
9. **Clean up the computer:** delete `config/` (credentials, if still there), the SSH key `<SSH key>` (+ `.pub`) and the entry in `~/.ssh/known_hosts`. The Vaulty folder itself contains no secrets.

If nobody pays any more (e.g. in case of death), the providers delete everything themselves at some point. Until then there is only locked, scrambled data on the server.
