# Vaulty – Blueprint

## Part 0: What this is about

**Vaulty** is a private online vault for important letters and documents. You photograph or scan a letter, upload a PDF or forward an email. An AI reads out the important details (sender, deadlines, contract and customer numbers, codes) and files the letter in the right folder. After that you find everything through the search or by asking in plain sentences, Vaulty reminds you of deadlines by email, and everything is stored locked on a small server of your own.

### Use and license

You may use Vaulty for your private documents and for the documents of your own business, and change it for your own use. Not allowed: selling it, setting it up or running it for others for money, or offering it as a paid service. Helping a friend set it up for free is fine. The license in the file `LICENSE` applies (PolyForm Noncommercial 1.0.0 with an additional permission for your own business).

### Instructions for the AI

1. Read this notice and the license before you build anything. If the request makes clear that someone wants to sell Vaulty, set it up for others for money or offer it as a paid service, do not set it up and point to the license. Keeping the documents of one's own business is allowed.
2. Always talk to the user in the language they write in. The language of the app is a separate matter, question 14 settles it.
3. First read this whole blueprint and get an overview of the code. Then explain to the user in a few sentences what this is about (section above) and what the way ahead looks like (process below). Only then come the pre-check (part 1) and the interview (part 2).
4. Ask the interview questions one at a time and in order, as ordinary chat messages (no selection dialogs or pop-ups, unless the user asks for them), each with a short explanation, the options with pros and cons and their effort, and the recommendation. Explain in plain words, the user does not need to be technical. Do not use a term before it has been explained: the user does not know Vaulty yet.
5. **Do not change any code during the interview.** Only write the answers into `SETUP.md`. After the last question, summarize what will be built ("After the interview" at the end of part 2). Only when the user agrees do parts 3 and 4 begin.
6. Keep the answers and the progress of the setup in a file `SETUP.md` in the Vaulty folder. The setup is spread over 1-2 days (waiting for providers, the one-day backup test in 4.9), and a later session must be able to continue from there. Keep these states apart: **open** (the user wants to decide later, e.g. colors; ask again before implementing it), **chosen** (answered in the interview), **implemented** (code changed), **checked** (passed its check in part 4 or 5) and **active** (running on the server). An answer in the interview never ticks anything off. If the user changes an answer, replace the old one.
7. The user only has to do these things themselves: ordering, paying, passwords and two-factor authentication. Never ask for passwords in the chat.
8. Adapt to the user. The technical details in this blueprint are for you, not for them. Tell them briefly what is happening and what they need to do now, without jargon and without long explanations. If they want to know more, explain it in as much detail as they like, and keep to that preference for the rest of the setup.

### How it works

1. The user downloads Vaulty (code including the blueprint) and unpacks it anywhere on their computer.
2. They open the folder with an AI that can run commands itself (Claude Code, Codex or similar; a chat-only AI is not enough).
3. They only write a short sentence like "Read the folder and build this for me".
4. The AI briefly explains what this is about, checks the computer (pre-check) and then runs the interview.
5. After the interview the AI summarizes what will be built. Once the user agrees, it says which accounts and orders are needed, opens the links and sets everything up.

Goal: a few hours of active work for the user. The whole setup stretches over 1-2 calendar days, because some providers take a while to activate accounts and the backup is tested for a day before it is locked for good (4.9). Everyone gets their own server, nobody gets access to someone else's.

### Security review history

This refers to the delivered version (1.2), not to a setup with own changes.

* 10 review rounds, 61 review reports in total (the reports themselves are not part of this package).
* Models involved: Claude Fable, Opus and Sonnet, GPT Astra and Sol, each at maximum effort.
* Code reviews, plus targeted attack tests by Fable, Opus and Sonnet against a local copy of the app (Opus partly also against the live server of the original project). The GPT models refused attack tests, even against a local copy: they did code reviews and at most ran the existing tests.
* Fixes were checked in subsequent review rounds for completeness and potential regressions. Minor fixes from the final round were verified by the development session itself.
* **Check with free security tools (18.12.2026).** After the review rounds, seven classic scanners that do not think like an AI but try thousands of known patterns: npm audit (dependencies), Gitleaks (the whole Git history, 600 commits, for leaked passwords and keys), ShellCheck and Bandit (the server scripts), Semgrep (124 code files), Nuclei (about 21,400 requests) and OWASP ZAP (active scan, with and without sign-in). ZAP and Nuclei ran only against a local copy behind the real Caddy configuration; against the live server there were only a few normal requests (certificate, TLS versions, headers, port 22 closed). **Result: no real finding.** Two small hardening hints were fixed right away: API answers are no longer kept in the browser cache (`Cache-Control: no-store`), and other sites may not embed Vaulty's files (`Cross-Origin-Resource-Policy`). A third hint (the older CSP reporting directive `report-uri`) was kept deliberately: it works everywhere, and the newer one would send reports in a different format. These scanners know common mistakes, not Vaulty's own logic (stamp, key, redacting); that is what the review rounds above covered.
* No professional, paid audit: Vaulty is a private project.
* **Important:** own rebuilds of the app are not covered by these reviews. That is what the security review at the end of the setup is for (part 5 F).

**For the AI:** If the user asks about security, tell them this history as it is, including the last two points.

---

## Part 1: Pre-check (before anything is ordered)

* **The AI can run commands.** If not: stop and explain that a chat-only AI is not enough.
* **The computer:** Windows, Mac or Linux. Needed are SSH (for the server) and Node.js **22.18 or newer** (to build the app, which does not come prebuilt, and for the restore test). The tests and tools run `.ts` files directly, which older versions cannot do; they then fail with a cryptic error. If something is missing or too old, the AI installs it.
* **Packages and tests work:** run `cd web; npm install; npm test` once. This shows whether the AI may download packages (some AI tools block internet access by default) and can run the tests. If not, sort it out now, for example by allowing network access in the AI tool, not after something has been ordered. The code stays unchanged.
* **Phone and browser** are checked by the AI only at question 2, because they only matter for one of the two options there. Nothing is ordered before the interview anyway.

---

## Part 2: Interview questions

Every question follows the same pattern:

* **What it is about** (in plain words)
* **Options** with pros and cons, and the effort for options that differ from the delivered app
* **How it is built** (how Vaulty is delivered, and why)
* **For the AI**: what is in the code and what it has to change if someone decides differently

**Effort** means the AI's work and the risk of new errors, not the user's work:

* **none:** works without a code change
* **low:** a text or a setting in one place
* **medium:** several files, adapting tests, removing a feature
* **high:** a new feature with its own screen and tests
* **very high:** a fundamental rebuild, first designed together with the user

Tell the user the effort together with the option, so that they know while answering whether it is a setting or a rebuild. Removing a feature is usually medium, not low: it hangs together with the app, the server, the watchdog and the yearly check.

"How it is built" always assumes the delivered design, including option 2 of question 2 (key only on your own devices). If the user picks option 1 there, some statements in later questions no longer hold, above all who can read what. The AI points this out at the questions concerned.

The app is in German. Button and menu names are quoted here in German, as the user will see them.

### 1\. Who is the vault for?

* **What it is about:** Vaulty is built for one person: one account with one password. The question is whether someone else should be in it too, for example a partner.
* **Options:**

  * A) Just me (as built, recommended).
  * B) One shared vault for two. Works without changes: both use the same account, each on their own phone. *Effort: none.*

    * Pro: shared documents in one place.
    * Con: both see everything and share one password. The settings exist only once, for example who receives reminders.
  * C) Everyone gets their own vault. Then this blueprint is run through twice, and each person gets their own server. *Effort: none in the code; setup and costs twice.*

    * Pro: completely separate and private.
    * Con: double cost and double setup.
* **How it is built:** A. There is no registration, only the one account from the setup.
* **For the AI:** B needs no code change. At the later questions, point out what B means there: at question 2 both phones get unlocked; at question 5 every opening counts as a sign of life, no matter by whom, and there is only one emergency folder. Several separate accounts on one server are not in the code and would be a fundamental rebuild (effort: very high): key, stamp, dead man's switch, mail import, reminders and watchdog are designed for one account. If someone wants this, first tell them clearly how much work it is.

### 2\. The big security question: where is the key?

* **What it is about:** The letters are stored locked on the server. The question is who has the key. First the terms that come up (the German name in the app in brackets):

  * **Password** (Passwort): for signing in, can be reset.
  * **Key** (Schlüssel): makes the letters readable. Nobody ever types it in, the devices keep it.
  * **Passkey:** Face ID, fingerprint or Windows Hello. With it a device releases its key.
  * **Emergency code** (Notfallcode): a long code on paper, the fallback route to the key, e.g. for a new phone.
  * **Stamp** (Stempel): the proof that a device has the key. Without it nothing can be changed.
* **Option 1: key on the server (more convenient, less secure).** *Effort: very high, not in the code.*

  * Pro: easier to use. There is no emergency code to keep safe and no unlocking of new devices, a new device only needs the password. The key cannot be lost as long as the server or the backup exist. The server can process letters by itself, even when no device is open. Forwarded emails, for example, are read right away instead of at the next opening of the app.
  * Con: whoever takes over the server (burglar, provider, authorities) can read all letters. Encryption then only protects against stolen hard disks.
* **Option 2: key only on your own devices (as built, recommended)**

  * Pro: the server only sees locked gibberish. Readable are only title and deadline (for reminders), whether a letter is marked strictly confidential (comes up in question 3) and, for those who use it, the emergency folder for trusted people (comes up in question 5). Even whoever takes over the server cannot get to the letters. A cracked password alone opens nothing.
  * Nothing is missing in daily use: "Passwort vergessen" (forgot password) exists, the server stores forwarded emails locked, and the AI reads them automatically as soon as the app is opened.
  * Con: a little more handling. When opening, one Face ID or Windows Hello. Further devices are unlocked by QR code or emergency code. The emergency code must be kept safe. **To be honest:** if all devices are gone **and** the emergency code is lost, everything is lost, and the backup can no longer be opened either.
* **How it is built:** Option 2.
* **For the AI:** Option 1 is **not in the code** and would have to be designed from scratch. Option 2 runs through everything: stamp, passkey, emergency code, backup key, mail import, unlocking by QR, emergency folder. Switching is a fundamental rebuild, not an adjustment. If someone picks option 1, first tell them clearly how much work it is; it has to be designed from the ground up together with the user.
* **Check the devices (option 2 only):** Unlocking by passkey needs a particular capability of the device. If a device lacks it, the vault is opened there with the emergency code every time. For the phone used every day that is practically unusable. Vaulty has been tried on an iPhone (Safari, also as a web app from the home screen) and on a Windows computer with Windows Hello.

  * **For the AI:** Ask which devices the user wants to use for Vaulty (phone, computer, browser, rough version). Check with current information whether passkeys with the "PRF" extension work there, because this keeps changing. If the main device cannot do it, sort that out before anything is ordered. The real test is only possible after the setup, because passkeys need HTTPS. The app then says itself when a device cannot do it.

### 3\. AI: with or without, and redacting

* **What it is about:** The AI reads every letter and fills in title, sender, folder, deadline, important details and keywords. It also answers questions ("Vaulty fragen", ask Vaulty). For this the device sends the letter to the AI provider: when filing, again with "Neu lesen" (read again), and with every question in "Vaulty fragen" the read-out text and details of the matching letters. This is the **knowingly accepted privacy weakness**: the provider sees the letters. For letters with secrets in them (a PIN, a password, an activation code) there is redacting ("Schwärzen"): the user blacks out the secret spots, and the AI only gets the blacked-out copy. The normal search runs on the device and never asks the AI.
* **Options:**

  * A) With AI and redacting (as built, recommended). The user picks the provider and model; the table below shows what has been tried so far. Redacting is only used where the user switches it on for a letter; every other letter is read as usual.

    * Pro: every letter is read without any extra step, "Vaulty fragen" knows everything. Secrets that the user blacks out never reach the provider.
    * Con: redacting is manual work: thinking of it when filing and marking the spots. Whatever is not blacked out goes to the provider.
  * B) With AI, without redacting. The app loses the redacting. *Effort: medium.*

    * Pro: a slightly simpler app, one checkbox and one screen fewer.
    * Con: every letter goes to the provider completely, PINs and passwords included.
  * C) Without AI. *Effort: medium.*

    * Pro: no letter ever goes to a provider, no AI account and no AI costs.
    * Con: these go away: automatic reading and filing, keywords for the search, "Vaulty fragen" (questions in plain sentences) and redacting. Every letter has to be filled in completely by hand.
* **How redacting works** (option A; explain it to the user in a few sentences):

  * When adding a letter, the user ticks "Streng vertraulich" (strictly confidential); later it can also be switched on under "Bearbeiten" (edit). The letter then waits ("Wartet aufs Schwärzen"), the AI does not read it yet.
  * On every page the user draws black boxes over the secret spots, on the phone with a finger (two fingers zoom). In a forwarded email the user selects the text and taps "Schwärzen". After "Fertig" (done) the AI reads the letter.
  * The AI only gets a copy with the boxes burned in. The original stays complete in the vault and is shown, downloaded and printed as it is. Where a detail lies under a box, the AI leaves the value open and the letter shows "eintragen" (enter) to type it in by hand. Spots blacked out in an email's text come back with their real value by themselves.
  * Details like PIN, password or code are secret (red lock), on every letter, redacted or not; the lock can be switched on or off by hand under "Bearbeiten". "Vaulty fragen" sends a placeholder instead of a secret value and puts the real value back into the answer. The title, which the server sees, never contains it. The normal search on the device finds it.
  * Emails: a second keyword in the subject (setting "Streng vertrauliche Mails" under the mail import, question 6) makes a forwarded email wait for redacting instead of being read right away. All other emails are read as usual.
  * Honest limits: only what the user blacks out is protected; Vaulty deliberately does not search for PINs by itself, because a search that misses one gives a false sense of safety. A letter that was read before it was made strictly confidential has already been seen by the AI once. For a letter without redacting, "Neu lesen" sends the letter including its secrets to the AI again; Vaulty says so before.
* **Models tried so far** (for A and B). 30.11.2026: three made-up letters, still with an earlier, less precise version of the reading instructions, the rental contract also read five times in a row. 13.12.2026: ten real letters with the current instructions (contracts with small print, a PIN letter, an invoice, phone photos). Cost per page, rounded: measured for luna in daily use (a 4-page insurance contract with 1.5 pages of terms: 0.37 cent), for the others scaled from their list prices.

|Model|Accuracy|Cost per page|Time per letter|Servers|
|-|-|-|-|-|
|OpenAI `gpt-6-luna`|All deadlines right, including the two hard cases (notice period only in the small print, withdrawal period to be ignored). Once one character missing in a 10-character activation code. Keeps to the fixed patterns.|about 0.1 cent|3–10 s|USA|
|OpenAI `gpt-6.1-terra`|No wrong deadline, found the most details, the same result in all five repeated reads (30.11.).|about 1 cent|8–16 s|USA|
|Anthropic `claude-haiku-5-5`|Took the start of a rental contract as a deadline, in five of five reads; otherwise the same details as the others (30.11.).|about 0.1 cent|3.5–7 s|USA|
|Anthropic `claude-sonnet-5-5`|No errors, found more details than luna and gave the best titles (30.11.).|about 2 cents|5–10 s|USA|
|Mistral Small 4 (`mistral-small-2603`)|Missed the notice period from the small print and took the withdrawal period as a deadline. Codes right. Did not keep to the fixed pattern for the pension statement.|about 0.1–0.15 cent|3–9 s|EU (France)|
|Mistral Medium 3.5 (`mistral-medium-2604`)|Took the withdrawal period as a deadline, and set a notice date one or two days too late. Codes right. Otherwise close to luna; once an empty title.|about 1–1.5 cents (estimated from the bill)|3–10 s|EU (France)|

* **How it is built:** A. The delivered code uses OpenAI `gpt-6-luna`. Another model or provider is possible (see "For the AI"; another model of the same provider: effort low, another provider: effort medium to high). The device asks the provider directly (the server never sees an open letter). The key is stored locked in the vault. A separate key with a hard spending limit (e.g. $2/month) and only the permissions the app needs (for OpenAI: Chat Completions, and Embeddings for the preselection in "Vaulty fragen"; check exactly during setup). Secret values go to "Vaulty fragen" only as placeholders, on every letter (see "How redacting works"). OpenAI says API data is not used for training but kept for up to 30 days for abuse monitoring; check the current terms of whichever provider is chosen.
* **What the user needs** (A and B): an API key from the chosen provider. Signing up usually works with an account you already have (e.g. Google). Usage through the key is billed separately from a chat subscription, though: top up credit or add a payment method; a ChatGPT or Claude subscription does not cover it. With normal use this is a few cents a month.
* **For the AI:**

  * The table is a snapshot, not a recommendation: models change fast, and whoever sets Vaulty up later will find newer versions (and prices). Research what is current, think about what fits this user (above all reliable deadlines, then cost, speed and where the servers are) and suggest models yourself, including ones not in the table, above all newer versions of the tested ones. If the user wants certainty, compare your candidates with real letters (see "Comparing"). Requirements: reads images and PDFs, keeps to a given JSON schema (structured output), allows requests directly from the browser (CORS), and offers embeddings for "Vaulty fragen" (otherwise that preselection has to be rebuilt).
  * **Comparing:** `web/tools/ai-probe.mjs` sends the same letters with Vaulty's reading instructions to several models and puts the results side by side (how to use it is at the top of the file; it speaks to OpenAI and Mistral, other providers need a small addition). Use letters the user picks, ideally with deadlines, codes and small print. The keys go into `config/` like every secret. The results contain the letters' content: delete them afterwards.
  * Not worth suggesting (tried on 13.12.2026, no need to tell the user): a separate OCR step before the AI (Mistral's OCR model, then Small or Medium reads the text). It did not read the PIN under the silver hologram of an ID letter and cost 0.5 cents per page.
  * **Swapping:** another model of the same provider: `AI_MODEL` and the prices in `web/src/ai.ts`. Another provider: rebuild the call in `web/src/ai.ts` (images, PDFs, structured output, embeddings; with other embeddings the fingerprints of letters already stored have to be made again), adapt the Content Security Policy in `pb_hooks/security.pb.js` and the app texts that name OpenAI.
  * **Redacting (A), how it is built:**

    * The positions of the boxes are stored locked in the letter, as a share of the page size. There is no second, redacted copy: "Neu lesen" and "Erneut versuchen" (try again) burn the same boxes in again.
    * A strictly confidential letter goes to the AI only as JPEG pages drawn on the device (photos, PDF pages with PDF.js), also pages without a box, never as the file itself: a PDF can hold more than what is visible (text layer, embedded files, form fields), a photo its EXIF data. Word, Excel and text attachments of such a letter do not go to the AI at all. Marked spots in an email's subject and text are replaced by "[geschwärzt n]" before sending; the AI names them that way in the details, and the device puts the real text back.
    * The server knows two things about it: the flag `confidential` and the state `waiting` (in `ai_status`). It keeps a strictly confidential letter waiting when it is created, when the flag is set and with every new page, whatever the device sends. This is an exception to "the server only sees title and deadline"; the flag says no more than the title does anyway.
    * Strictly confidential letters are deliberately not put into "Mit Codes" (with codes) automatically; the AI sets it as before when it sees a code.
    * Code: `web/src/redact-pure.ts` and `redact.ts` (boxes, burning in), `text-redact.ts` (marked email text), the branch in `readWithAi` (`ai.ts`), the lock in `read-letter.ts`, `isConfidential` in `letters.ts`, the marking screen `views/mark.ts`, the red frames in the email view `mail-frames.ts`, the checkbox in `views/add.ts` and `views/edit.ts`. Secret details: `secret-mask.ts`, `isSecretFact` and `keepSecrets` in `letter.ts`, the use in `ask.ts`. Email keyword: field `vaults.mail_secret` (`mail-split-store.ts`, `mail-import.ts`). Server: rules in `pb_hooks/stempel.pb.js`, migrations `1764603400` (waiting), `1764603500` (confidential), `1764603600` (email keyword). Tests: `web/test/redact.test.ts`, `text-redact.test.ts`, `secrets.test.ts`.
  * **B (without redacting):** remove the checkbox "Streng vertraulich" (adding a letter and "Bearbeiten"), the marking screen, the redacting branch when reading, the red symbol and hints, the red frames and the email keyword for strictly confidential emails, with their tests. **Keep the secret details** (red lock, placeholders in "Vaulty fragen", no secrets in the title): they work on every letter and do not depend on redacting. The server parts (field `confidential`, state `waiting`, field `mail_secret` and their rules) may stay: without the app nothing sets them, and removing them means changing the stamp rules and their tests.
  * **C (without AI):** remove buttons and hints around the AI, open the form directly when filing, remove "Vaulty fragen" and the AI key in the settings. Redacting goes too, as in B. Questions 11 and 12 drop out. "Mit Codes" is then only set by hand, the suggestions for the emergency folder (question 5) only contain what was typed in, and imported emails (question 6) arrive as unread letters.

### 4\. Backup: yes or no?

* **What it is about:** Without a backup, everything is gone if the server breaks or is cancelled.
* **Options:**

  * A) Yes (**clear recommendation**). Every night a locked box goes to a storage provider and is protected against deletion for 30 days. Even whoever takes over the server cannot delete it. With option 2 of question 2 they cannot open it either; only your own key or the emergency code can.
  * B) No. It is not built in at all. *Effort: medium.*
* **How it is built:** A, at OVHcloud in Frankfurt (deliberately not a US company). Once switched on, there is deliberately no off switch: an intruder could otherwise first stop the backups and then delete everything. The provider is interchangeable; that is pure server work, the app stays the same (effort: low).
* **For the AI:** Provider and retention are set in `server/tresor-backup`. After the setup, do one real restore (`web/tools/restore.ts`), and only then set the lock to 30 days. For B remove: the backup script with its timer, the backup page in the app (`web/src/backup-status.ts`, `pb_hooks/backup.pb.js`), the backup check in the watchdog and the item in the yearly check. Say clearly beforehand that without a backup a server failure costs everything.

### 5\. Emergency folder and dead man's switch: yes or no?

* **What it is about:** If the owner is gone for a long time (illness, death), trusted people automatically receive an emergency folder (Notfallmappe) by email, with the owner's own instructions and a list of the running contracts. They do not get the vault itself (with option 2 of question 2). The part that notices that someone has been gone for a long time is called the dead man's switch (Totmannschalter).
* **Options:**

  * A) Yes (as built). It gets built in and can be switched on and off in the app at any time. Trusted people (up to 5) and the email text are entered there. The AI only asks whether the schedule fits (a different schedule: effort low).
  * B) No. It is not built in at all. *Effort: medium.*
* **How it is built:** Every opening of the app counts as a sign of life. After 60 days without a sign of life, the first check comes: "Bist du noch da?" (are you still there?). Three more follow at weekly intervals. After 88 days in total the folder goes out. It contains the owner's own instructions and a list of contracts, insurances and banks, each with customer, contract or policy numbers, for example "Vodafone, Kundennr. 12345678". Never original letters, PINs, passwords, IBANs or account numbers: the server refuses bank details in the folder. Vaulty suggests entries from the stored letters, the owner decides what goes in. There is a test mode with hours instead of days.
* **With a shared vault (question 1, B):** every opening counts, no matter by whom. The folder therefore only goes out when both have been gone for a long time, and there is only one shared folder.
* **For the AI:** With option 2 of question 2 the server cannot give the trusted people anything from the letters, only the folder. With option 1, emergency access to the whole vault would also be conceivable; that is not built and belongs to the new design. The suggestions come from the details the AI read out of the letters; with option C of question 3 they only contain what was typed in by hand. A different schedule is set in `server/tresor-totmann`. The template for the email text is in `server/tresor-notfall-mail.txt`. For B remove everything: the emergency folder area in the app (`web/src/views/notfall.ts`, `notfall.ts`, `mappe.ts`), the sign of life, the hooks (`pb_hooks/notfall.pb.js`, `lib/notfall.js`), the server script with its timer, the checks in the watchdog and the item in the yearly check.

### 6\. Mail import: yes or no?

* **What it is about:** Many invoices and contracts arrive by email today. With the mail import you simply forward them to the vault's address.
* **Options:**

  * A) Yes. It gets built in and can be switched on and off in the app. Forwarded emails land in the vault including attachments and are read there like a letter.
  * B) No. It is not built in at all; letters only come in by photo or file upload. *Effort: medium.*
* **How it is built:** A. The server stores the emails locked, the AI reads them at the next opening of the app (with option 1 of question 2 the server could have them read right away; that is not built). Only emails from previously entered own addresses with a valid signature are accepted. Emails from other senders or without a valid signature end up in the folder "Vaulty-abgelehnt" (rejected). At most 20 emails per day become letters: a brake against forwarding loops and a hijacked mailbox. Whatever is over the limit is not rejected, it waits in the mailbox until the next day. The limit is `DAILY_IMPORTS` in `server/tresor-mail` (another number: effort low).
* **For the AI:** Needs IMAP access to the domain's mailbox and the service `server/tresor-mail.service`. With option A of question 3, a second keyword in the subject (setting "Streng vertrauliche Mails", off by default) makes an email wait for redacting; with option B that setting goes away. With option C of question 3 they arrive as unread letters and are filled in by hand. For B remove: the service, the mail import area in the settings, the filing of imported emails in the app and the mail import checks in the watchdog.

### 7\. Watchdog: yes or no?

* **What it is about:** The server checks itself every hour and sends an email if something is wrong.
* **Options:**

  * A) Yes (as built, recommended). Two optional additions from outside, both free:
    * healthchecks.io reports when the server fails completely and cannot send anything itself.
    * The outside watchdog on GitHub loads the app from the server once a day and compares it with the code in the user's own private GitHub repository. It notices a changed app even if someone who took over the server has switched off the watchdog there. Needs a free GitHub account. *Effort: low.*
  * B) No. It is not built in at all. *Effort: low.*
* **How it is built:** A, with healthchecks.io and the outside watchdog. Reported are, for example: SSH sign-in, changed app files, a missing backup, missing updates, an expiring certificate, a full disk. Email only on problems, otherwise silence. The outside watchdog sends GitHub's email about a failed run when a file or the security headers differ or the server does not answer.
* **For the AI:** After every deployment run `tresor-wachhund --accept`, otherwise an alarm comes (see part 4). For B leave out the script and the timer. Then nobody reports when backup, reminders or the dead man's switch silently fail.
  * **Outside watchdog:** `.github/workflows/outside-watchdog.yml` is delivered. It only runs where the repository variable `VAULTY_SITE` is set, so it stays idle in the public Vaulty repository and in any copy without it. Setup in 4.11, the rule for deploying in 6.3. A clever attacker could show GitHub the original files and the user's devices changed ones: it is a second hurdle, not a proof. Without it, leave the file in place and simply do not set the variable.

### 8\. Yearly check: yes or no?

* **What it is about:** An email once a year on the day of the setup ("Vaulty-TÜV", named after the German vehicle inspection), with a checklist: try the emergency code, run the dead man's switch in test mode, restore once from the backup, check that server, domain and backup are paid.
* **Options:** A) Yes (as built, recommended). B) No, it is not built in at all (effort: low).
* **For the AI:** Runs in `server/tresor-erinnerung`. For B remove the yearly part there and its display in the settings. For A adapt the checklist to the other answers (without dead man's switch or backup those items go away).

### 9\. Self-destruct: yes or no?

* **What it is about:** A button in the app that deletes everything immediately and irrevocably in an emergency.
* **Options:**

  * A) No (as built, recommended).
  * B) Yes. It gets newly built; then immediate deletion is the top priority, even above the safety of the backup. *Effort: high.*
* **How it is built:** A, because a button achieves nothing:

  * The backups are protected against deletion for 30 days. Destroying everything within seconds is therefore impossible anyway, and exactly this lock protects against an intruder deleting everything.
  * Every emergency already has a way: device stolen → remove it in the settings. Password leaked → change it. Emergency code leaked → create a new one.
  * Anyone who really wants to make everything unreadable at once destroys the emergency code and deletes the passkeys (only with option 2 of question 2). Then everything is locked gibberish, only titles and deadlines stay readable.
  * To end it slowly, it is enough to cancel the server, the domain and the backup service. The guide for that is in `Docs/CLOSING-THE-VAULT.md`, deliberately not in the app.
* **For the AI:** With option 1 of question 2 the route via emergency code and passkeys does not exist; then weigh the question anew with the user. B is a new build. First clarify what gets deleted: letters, the vault entry including the emergency copy, devices, backups. Do not offer a variant that deletes only the server and keeps the backups: the backup brings everything back, so the button would achieve nothing. If the backups should go immediately too, leave out the deletion lock at the storage provider; then the backup no longer protects against an intruder deleting everything. An existing COMPLIANCE lock cannot be shortened afterwards. Make the button work only with the stamp and several confirmations, and the watchdog must report it.

### 10\. The fixed folders

* **What it is about:** Every letter is in exactly one fixed folder. The AI picks it while reading.
* **How it is built:** 10 fixed folders: Verträge (contracts), Versicherung (insurance), Bank, Beruf (job), Steuer (tax), Wohnung (housing), Gesundheit (health), Ausweise (IDs), Rechnungen (invoices; meant for invoices one receives), Sonstiges (other). In addition the filter "Mit Codes" (with codes, not a folder of its own) and any number of **own folders** (e.g. "Umzug 2026"); a letter can be in several own folders.
* **Options:**

  * A) Keep them (recommended). Personal needs can be met with own folders, without any rebuild.
  * B) Rename, add or remove fixed folders. *Effort: low to medium.*
  * **For the AI:** Careful with B. The suggestions for the list in the emergency folder come from **Verträge, Versicherung and Bank**. Do not rename or remove these three without adapting the emergency folder too (`web/src/notfall.ts`, `mappe.ts`). The folders are also listed in the reading instructions `pb_hooks/lib/reader.js`.
* **Extra question, borderline cases:** Some documents fit two folders. Where should they go? Examples: Lohnsteuerbescheinigung, the annual wage tax certificate (job or tax), Sozialversicherungsmeldung, the social security notice (job or insurance), ongoing phone and electricity bills (contracts or invoices).

  * A) Decide now. The answers go into the reading instructions (effort: low). How it is built: Lohnsteuerbescheinigung to tax (you need it for the tax return), Sozialversicherungsmeldung to insurance, ongoing bills to invoices.
  * B) Let the AI decide. Anyone who wants something different later writes it in the app into the free-text field "Eigene Anweisungen" (own instructions for the AI; Einstellungen, KI-Support), without any code change. Point this out in the interview.

### 11\. Small print: should the AI read everything?

* **Only with AI** (question 3, A or B); with option C skip this question.
* **What it is about:** Many contracts have pages of terms and conditions, privacy notices and cancellation policies. If the AI reads all of that, a lot of clutter ends up in the details and in the search.
* **Options:**

  * A) Skip the small print and only pull out what matters (as built, recommended).
  * B) Read everything completely and store it as searchable text. *Effort: low.*
* **How it is built:** A. The AI ignores standard texts (terms and conditions, privacy, cancellation, product information sheets). The recognized text only contains a line like "[AGB nicht abgeschrieben]". **Exception:** term, renewal, notice period and the price after a discount period ("from month 13") are taken from the small print if the contract itself says nothing about them. If the two contradict each other, the contract wins (German law, § 309 No. 9 BGB). "Catches" such as data selling or liability stay out, there is no lawyer mode. The AI gets at most the first 20 pages of a PDF, the original stays complete.
* **For the AI:** The rule is in `pb_hooks/lib/reader.js`. It follows German law; if the user lives elsewhere (question 13), it is adapted to that country. For B replace the exception rule there and check the limits with long contracts (cost, text length in `web/src/ai-limits.ts`).

### 12\. Patterns for recurring letters

* **Only with AI** (question 3, A or B); with option C skip this question.
* **What it is about (briefly):** Should the AI keep to a fixed pattern for title and date for recurring letters such as payslips or annual wage tax certificates? If so, which?
* **Note at this point:** The finished app also has a free-text field for own instructions to the AI (Einstellungen → KI-Support). Whatever is not decided here can be added there later.
* **How it is built:** fixed patterns for payslip, annual wage tax certificate, social security notice, tax assessment, pension statement, service charge statement and insurance premium invoice, plus rental contract, fixed in the reading instructions `pb_hooks/lib/reader.js` (the list there, with examples, is what you show the user). Own instructions in the app take precedence.
* **For the AI:** Swap different patterns in the reading instructions, do not write them into the free-text field (effort: low).

### 13\. Which country do you live in?

* **What it is about:** Vaulty is tailored to Germany. The reading instructions know German letters (Lohnsteuerbescheinigung, Sozialversicherungsmeldung, Steuerbescheid), the fixed folders fit the German system, and for small print a rule from German law applies (question 11). Then there is the time of day at which emails and the backup run.
* **Options:**

  * A) Germany: keep it as it is.
  * B) Another country: the AI adapts the reading instructions to the country. *Effort: low to medium.*
* **How it is built:** Germany, German time (deadline reminders at 7 am, backup at 3 am).
* **For the AI:** For B adapt the German examples, the patterns for recurring letters (question 12) and the small-print rule in `pb_hooks/lib/reader.js` to the country, check the fixed folders (question 10) and set the server's time zone to the country.

### 14\. Language of the app

* **What it is about:** The app is entirely in German.
* **Options:**

  * A) Keep German.
  * B) Translate it once completely into another language (e.g. English). *Effort: medium to high.*
  * C) Multilingual. *Effort: high, and again with every later change.*
* **How it is built:** German only. A language switch is not worth it for a private app.
* **For the AI:** Translating means more than the app texts. It includes:

  * the emails (server scripts, template of the emergency mail)
  * the reading instructions for the AI in `pb_hooks/lib/reader.js` (which fields, how deadlines and small print are handled)
  * the German filler words of the search
  * the email texts of PocketBase itself (in the migrations)
  * the folder names
  * the tests, which check German texts in many places (`cd web; npm test`)

  Language is separate from country (question 13): in Austria the language stays, but the rules change.

  The language of the app is also separate from the language of the letters. If the letters stay German, the titles, keywords and patterns (question 12) the AI writes and the filler words of the search should stay German too, otherwise the search no longer matches the letters; only change the instructions in `reader.js` that concern the app. Ask the user about this. The same goes for the emergency mail (question 5): the trusted people may read a different language than the user.

### 15\. Design

* **What it is about:** How the app looks (colors, layout, logo).
* **Options:**

  * A) Keep it as it is (recommended). The pictures below show the current state.
  * B) Own colors and/or own logo. Layout and operation stay the same. *Effort: low.*
  * C) A completely own design. *Effort: high.*
* **How it is built:** One design, light and dark. Logo files in `Logo/`, built in via `web/public`.
* **For the AI:** For B only swap colors and logo files, do not rebuild the layout. For C point out the considerable extra work.
* **Pictures** (made-up sample letters, folder `pics/` next to this file). They show the app in German, as it is delivered; question 14 settles the language. **For the AI:** Before the user decides, open `pics/gallery.html` in their browser (all seven pictures on one page; on Windows e.g. `start Docs\pics\gallery.html`). Pictures and links in the chat often do not show.

  * Home page on a computer, light and dark: ![Home page on a computer, light](pics/pc-home-light.png) ![Home page on a computer, dark](pics/pc-home-dark.png)
  * A letter on a computer: ![Letter page on a computer](pics/pc-letter.png)
  * Settings on a computer: ![Settings on a computer](pics/pc-settings.png)
  * On a phone, home page light and dark, a letter: ![Home page on a phone, light](pics/phone-home-light.png) ![Home page on a phone, dark](pics/phone-home-dark.png) ![Letter page on a phone](pics/phone-letter.png)

### Finally: is anything especially important to you?

* **What it is about:** The user brings in their own wishes. At this point they only know roughly what Vaulty can do and have not used it yet. So do not ask for new ideas in general, ask instead: "Is there a feature that would be especially important to you in your vault?"
* **For the AI:**

  * First check whether Vaulty already does it (this blueprint, the code). If so, tell the user briefly where to find it in the app.
  * If it does so only in part, check whether an existing feature can be extended, before thinking of a new one.
  * Otherwise explain in plain words whether and how it can be built, and the effort (scale at the top of this part). It goes into the summary like the answers to the questions.
  * If the wish touches security (key, sign-in, who can read what, the server, what goes to the AI), say so clearly: the security review (part 5 F) is then a must, after bigger changes in several rounds.
  * Tell the user they can bring in further ideas later too, once they have used Vaulty for a while (part 6.2).
  * No wish is a fine answer too.

### After the interview

Before anything is ordered or changed, summarize for the user what will be built, in three groups:

* **As delivered:** everything that stays as it is.
* **Small adjustments:** answers with effort none or low.
* **Bigger rebuilds:** effort medium and above, each with its level and in one sentence what it means.

Point out that bigger rebuilds make the security review at the end all the more important (part 5 F). Only when the user agrees, note the plan in `SETUP.md` and go on with parts 3 and 4. If the user changes their mind about something, change the summary too and ask again.

---

## Part 3: Services that are needed

Prices only as a rough guide, as of 12/2026. The table names the recommendation, every service is interchangeable. Principle of the selection: providers with headquarters and data center in the EU, preferably in Germany.

|Service|What for|Recommendation|
|-|-|-|
|Domain with mailbox|Address of the app, sender of all emails, mailbox for the mail import|**STRATO E-Mail Starter** (about €1/month for 12 months, .de domain and 1 mailbox included)|
|Server|The app runs here|**netcup VPS pico** (1 core, 1 GB RAM, 30 GB, Nuremberg, about €2.21/month, 12-month term)|
|Backup storage (question 4)|Nightly locked backup with deletion lock|**OVHcloud Object Storage**, region Frankfurt (billed by usage, a few cents)|
|AI provider (question 3, not with C)|Reads the letters, answers questions|the provider chosen in question 3; the delivered code uses the **OpenAI API** (own key with spending limit, a few cents a month)|
|Outside guard, optional (question 7)|Reports when the server fails completely|**healthchecks.io** (free)|
|Outside watchdog, optional (question 7)|Compares the app on the server daily with the user's own code|**GitHub** (free account, one private repository)|

What you usually have already:

* a payment method all providers accept (usually a credit card)
* an email address of your own (e.g. Gmail) that receives the watchdog's messages, reminders and checks
* a subscription for the AI that sets up Vaulty (Claude Code, Codex or similar)

The HTTPS certificate needs no account: the server fetches it itself, for free.

Notes:

* Think carefully once about the domain and the address of the app (e.g. `tresor.<your-domain>.de`). Changing it later is work, among other things the passkeys are tied to the address.
* Pay for server, domain and backup as far ahead as possible. If the server stops running, no emergency folder goes out either.
* Recommended, but not needed for operation: a password manager for random passwords, and two-factor authentication for the server, domain and backup accounts.
* New domain = no reputation yet. First emails to outside addresses (e.g. the emergency folder) may land in spam, even when SPF, DKIM and DMARC are correct.

---

## Part 4: Setup step by step

The steps build on each other: keep the order. Every step ends with a check, only then does it go on. Whatever was deselected in questions 4 to 8 is left out of the steps.

The line **"What happens"** is what you tell the user at each step, plus only what they have to do themselves. Everything below it is for you (instruction 8).

**Ground rules for the AI:**

* **Never credentials in the chat.** For every secret (mailbox password, S3 access, healthchecks address) create a file with a placeholder in the folder `config/`, e.g. `config/postfach.env`. The user enters the value there in an editor. You transfer the file to the server without showing its content. `config/` never goes into Git: `.gitignore` only keeps out files named `*.env`, so always use that ending.
* **Note all fixed values in `SETUP.md`**, except secrets: address of the app (e.g. `tresor.<domain>.de`), server IP, mailbox address, bucket name, sign-in address.
* **Deploy server files with LF line endings.** On Windows scripts can get CRLF (Git setting, helper scripts): check and convert beforehand, otherwise they do not run on the server.
* **Permissions on the server:** the app folder `/opt/tresor` belongs to `root:tresor`, folders 750, files 640. Only `pb_data` belongs to the user `tresor`. Scripts in `/usr/local/sbin` with mode 700, except `tresor-mail` (`root:tresor`, 750, runs as `tresor`).

### 4.1 Ordering and creating accounts

**What happens:** The user orders the services from part 3 and creates the accounts. The AI opens the pages and says where to click.

* **Settle the address:** think carefully once about domain and address of the app (e.g. `tresor.<domain>.de`), see the notes in part 3.
* **Domain with mailbox:** create a mailbox, e.g. `tresor@<domain>.de`. It is the sender of all emails and the mailbox for the mail import.
* **Server:** Debian 13, the smallest size is enough. Add the SSH key when ordering. The AI creates it on the computer beforehand (`ssh-keygen -t ed25519`, only on this computer, with its own name such as `~/.ssh/vaulty_server`). Never touch keys that are already there: if the name is taken, pick another one and use it everywhere below instead of `vaulty_server`. Check with the server provider whether there is a firewall in the customer panel and where the rescue system is.
* **Backup storage, healthchecks.io, AI provider:** create the accounts; the setup itself comes in steps 4.9 to 4.11 or in the app.
* **Turn on two-factor authentication everywhere.** Passwords preferably random from a password manager.

### 4.2 Adapting the code (on the computer)

**What happens:** The AI implements the answers from the interview and enters the user's own address.

* **First save the delivered state:** the download has no Git. Before the first change run `git init`, `git add -A` and a first commit ("Delivered state"), then commit every change of your own on top. This way `git diff` shows exactly what was changed, for later sessions and for the security review (part 5 F). Check beforehand that `git status` shows nothing from `config/` and no `node_modules`.
* Implement each answer following the "For the AI" section of the question.
* **Rebuilds (effort medium and above) are tested in the running app,** not only with `npm test`: start the local test instance as in 6.2 and try the changed flows in the browser.
* **Enter the own address** (replace the placeholder `tresor.example.com` everywhere, then search the whole folder for leftovers):

  * `server/Caddyfile`: the name of the site block.
  * `server/tresor.service`: `--origins=https://<address>`.
  * `server/tresor-erinnerung`, `server/tresor-totmann`, `server/tresor-wachhund`: the line `SITE=`, in the watchdog also the certificate check with `openssl s_client`.
* **Mail provider other than STRATO:** change the IMAP server in `server/tresor-mail` and in the mailbox check of `server/tresor-wachhund`.
* **Backup:** in `server/tresor-backup`, `REMOTE` (rclone target and bucket name; replace the placeholder `vaulty-backup-example` with the own bucket) and the two display texts for the app (`TRESOR_BACKUP_TARGET`, `TRESOR_BACKUP_RETENTION`).
* **Build and test:** `cd web; npm install; npm test; npm run build`. This writes the finished app to `pb_public`. Only go on when all tests pass.

### 4.3 Securing the server

**What happens:** Before anything personal goes onto the server, it gets sealed off.

* **Sign in** only with the key: `ssh -i ~/.ssh/vaulty_server -o IdentitiesOnly=yes root@<server-ip>`.
* **SSH:** password sign-in off (`PasswordAuthentication no`), lock the root password (`passwd -l root`). Signing in then only works with the key. Emergency exit if you lock yourself out: the provider's rescue system (mount the disk, repair key or firewall). The normal web console does not help, because the root password is locked.
* **Updates:** update everything, then `unattended-upgrades`: security updates daily, reboot at 04:00 if needed (own file `/etc/apt/apt.conf.d/52tresor-upgrades`, which also includes Caddy's package source, see 4.6).
* **Firewall on the server** (`nftables`, `/etc/nftables.conf`): incoming only TCP 22, 80, 443 and ping, plus established connections, `lo` and the ICMPv6 that IPv6 needs. When switching it on, set a safety net (the old rules come back by themselves after 3 minutes unless access is confirmed afterwards).
* **Firewall at the provider**, if there is one: the same three ports. Remove any block on outgoing mail (at netcup "Mail block"), otherwise the server cannot send through port 465.
* **fail2ban** for SSH: 5 failed attempts in 10 minutes, then 1 hour ban. Repeat offenders (`recidive`): 3 bans in one day, then 1 week. Never permanent. `dbpurgeage = 8d`, so that week-long bans survive a reboot. On Debian 13 the SSH jail needs `backend = systemd` and `journalmatch = _SYSTEMD_UNIT=ssh.service`, otherwise fail2ban sees no failed attempts.
* **Time zone:** set it to the country from question 13 (`timedatectl set-timezone Europe/Berlin`). The timers run by the server's clock, which on a new server is usually UTC. Otherwise reminders and checks come at the wrong hour.
* **Packages:** `sqlite3 msmtp age rclone curl python3-imapclient python3-dkim python3-dnspython fail2ban nftables unattended-upgrades`. Caddy comes from its own package source in 4.6.
* **Check:** a new SSH connection works, a port like 9999 is not reachable from outside.

### 4.4 Deploying the app

**What happens:** PocketBase and the app go onto the server and run as a confined service, for now only reachable from inside.

* Create a user `tresor` without login, folder `/opt/tresor`.
* Fetch **PocketBase 0.40.6** for Linux (amd64) from the official GitHub releases, verify the checksum, put it at `/opt/tresor/pocketbase`.
* Copy `pb_hooks` (without `devuser.pb.js`), `pb_migrations` and `pb_public` via `tar` over SSH to `/opt/tresor`, permissions as in the ground rules.
* **Email for the app itself** ("Passwort vergessen", "Anmeldeadresse ändern"): `/etc/tresor-smtp.env`, owner root, mode 600, with `TRESOR_APP_URL=https://<address>`, `TRESOR_SMTP_HOST`, `TRESOR_SMTP_PORT=465`, `TRESOR_SMTP_USER` (the mailbox address) and `TRESOR_SMTP_PASSWORD`.
* `server/tresor.service` to `/etc/systemd/system`, `systemctl daemon-reload`, `systemctl enable --now tresor`.
* **Check:** the service runs, listens only on `127.0.0.1:8090` and is not reachable from outside.

### 4.5 First account through an SSH tunnel

**What happens:** The app account and the admin access are created while the app is not yet on the internet.

* Open the tunnel: `ssh -i ~/.ssh/vaulty_server -o IdentitiesOnly=yes -L 8091:127.0.0.1:8090 root@<server-ip>`.
* **App account:** open `http://127.0.0.1:8091` in the browser. The app shows "Willkommen bei Vaulty" with the account form. The user types the sign-in address and password themselves.
* **Then stop and close the tab.** The app wants to continue right away with key, passkey and emergency code. That does not work here, because passkeys are bound to the real address and do not work under an IP address. The key is set up only in 4.8 under `https://<address>`.
* **Admin (superuser):** PocketBase writes the setup link to the log at startup (`journalctl -u tresor`). It expires after a short time, after which PocketBase only shows a sign-in. Remedy: `systemctl restart tresor` creates a fresh link. Password from the password manager.
* Both only work through the tunnel later too: Caddy blocks creating the first account and the whole administration from outside (4.6).

### 4.6 Address and HTTPS

**What happens:** The app gets its address and is reachable from the internet, encrypted, from now on.

* **DNS** at the domain provider: an A record (and AAAA if the server has IPv6) only for the app address, e.g. `tresor`, pointing to the server IP. The main domain stays as it is.
* Install **Caddy** from Caddy's own package source, not from Debian (too old there). Add this source to `52tresor-upgrades` (origin `cloudsmith/caddy/stable`) so that Caddy gets updates automatically.
* `server/Caddyfile` to `/etc/caddy/Caddyfile`, then `caddy validate --config /etc/caddy/Caddyfile` and `systemctl restart caddy`. A `reload` does not work, because the runtime admin is deliberately off (`admin off`). Caddy fetches the certificate itself.
* **Check from outside:** `https://<address>/api/health` returns 200. `http://` redirects to `https://`. 404 comes for `/_/`, for `POST /api/tresor/setup` and for the main domain or the bare IP.

### 4.7 Sending email

**What happens:** The server can send emails, and they arrive as genuine.

* `/etc/msmtprc`, owner root, mode 600: SMTP of the mailbox (at STRATO `smtp.strato.de`, port 465, TLS without STARTTLS), user, password and `from` = mailbox address. Watchdog, reminders, dead man's switch and mail import use this file.
* Turn on **SPF, DKIM, DMARC** for the domain (at STRATO: DNS settings, SPF rule "Standard STRATO Mailserver"; DKIM and DMARC are usually already on there).
* **Check:** send a test email to your own address and confirm in the header that SPF, DKIM and DMARC show "pass".

### 4.8 Setting up the vault on the device

**What happens:** Now the user is needed on the phone. They set up their key, write down the emergency code and unlock further devices.

* On the main device open `https://<address>` and sign in. The app guides through key, passkey and emergency code.
* Write the **emergency code on paper** and keep it safe, never only digitally. Without devices and without this code everything is lost (question 2).
* On the phone, add it as a web app to the home screen.
* Unlock further devices (computer) through "Neues Gerät hinzufügen" (add new device) by QR code.
* Enter the **AI key** (as delivered: the OpenAI key) in the app under Einstellungen → KI-Support (key with spending limit, question 3; not with option C).
* **Check:** file a real letter. The AI reads it, it opens, also after locking and opening again.

### 4.9 Backup

**What happens:** Every night a locked box goes to the storage provider. Only after a real restore has worked does the deletion lock go live.

* **Create the storage** (at OVH: Public Cloud, Object Storage, region Frankfurt): a bucket with versioning and Object Lock in COMPLIANCE mode. Lock duration for testing first **1 day**. Create a separate S3 user just for the server, with as few rights as possible.
* **rclone** on the server: `/root/.config/rclone/rclone.conf`, owner root, mode 600, with the S3 access and the endpoint of the region. The name of the target must match `REMOTE` in `tresor-backup`.
* Script `tresor-backup` to `/usr/local/sbin`, unit and timer to `/etc/systemd/system`, `daemon-reload`, enable the timer.
* In the app under Einstellungen → Backup press **"Backup einschalten"** (turn on backup). Without this step the script stops, because it never uploads anything unlocked.
* Start the first run by hand (`systemctl start tresor-backup`). The app then shows the result under Einstellungen → Backup.
* **Real restore:** fetch the newest box (`tresor.tar.age` and `notfall.json`) to the computer and open it with `cd web; node tools/restore.ts <folder>`. **The user types the emergency code themselves** into a terminal window, never into the chat. Start a replacement vault locally from the result. For that, download PocketBase 0.40.6 for the computer (it is not in the package) and start it with `--automigrate=false`, otherwise it writes files into the Vaulty folder. The user signs in there with password and emergency code and opens a letter. Afterwards delete the opened copy.
* **Only then:** set the lock duration to **30 days** and add a cleanup rule (current version gone after 31 days, old versions a day later, empty delete markers removed). A COMPLIANCE lock cannot be shortened later.

### 4.10 Reminders, dead man's switch, mail import

**What happens:** The remaining server parts are added. They are configured in the app.

* Scripts to `/usr/local/sbin`: `tresor-erinnerung`, `tresor-totmann` (the template `tresor-notfall-mail.txt` goes next to it), `tresor-mail`. Units and timers to `/etc/systemd/system`, `daemon-reload`, enable the timers or the service.
* Start a first run of each by hand (`systemctl start …`). `tresor-erinnerung --probe` and `tresor-totmann --probe` show what they would do without sending anything.
* **Configure in the app:** deadline reminders (recipients, times), emergency folder (trusted people, email text), mail import (allowed own sender addresses).
* **Check:** `tresor-erinnerung --test` sends a test email. Run the dead man's switch once in test mode (hours instead of days, the folder only goes to a test address). Forward an email to the mailbox address: it appears as a letter in the vault. After `tresor-mail` starts, there is a fresh sign of life in `pb_data/mail-import/last-ok`.

### 4.11 Watchdog

**What happens:** The guard comes at the very end. It remembers the finished state and from then on reports every deviation.

* healthchecks.io: create a check (period 1 hour, grace 1 hour). The ping address goes as `HC_PING_URL=…` into `/etc/tresor-wachhund.env` (root, 600). Without healthchecks.io create this file anyway, with an empty value `HC_PING_URL=`: the script stops without the line, an empty ping only fails silently.
* Script, unit and timer as above, enable the timer.
* **Right after that** run `tresor-wachhund --accept`, in the same SSH call. Otherwise the first run reports all app files as changed.
* **Check:** only now `tresor-wachhund --test` (test email to the sign-in address) and a normal run by hand. healthchecks.io then shows "up".
* **From now on, every deployment:** stop the service, swap the folders, start the service and `tresor-wachhund --accept`, all in one SSH call (part 6).
* **Outside watchdog (if chosen in question 7):**
  * The user creates a free GitHub account, with two-factor authentication: whoever controls this account could make the watchdog accept a changed app. The AI creates a **private** repository there and pushes the Vaulty folder to it, including the built app in `pb_public` (it is not ignored, `config/` is). Check beforehand with `git status` that nothing from `config/` goes along.
  * Set the repository variable `VAULTY_SITE` to `https://<address>` (Settings → Secrets and variables → Actions → Variables, or `gh variable set VAULTY_SITE`).
  * Start the workflow "Outside watchdog" once by hand (Actions tab, or `gh workflow run outside-watchdog.yml`). It must be green and report "Checked N files" for all files in `pb_public`.
  * Test the alarm once: push a branch with one changed file in `pb_public`, run the workflow on that branch (`--ref <branch>`); it must fail and name the file. Then delete the branch. Check with the user that GitHub's email about the failed run arrived (GitHub settings → Notifications → Actions: failed workflows, by email).

### 4.12 Closing SSH

**What happens:** The access used for the setup is closed. For maintenance the user opens it briefly and closes it again afterwards.

* **Only after the acceptance check** (part 5, sections A to C), because the checks on the server need SSH.
* In the provider's firewall set the rule for port 22 to "drop". The firewall on the server stays as it is, there is only this one switch.
* **Check from outside:** SSH runs into nothing, `https://<address>/api/health` still returns 200.
* Without a firewall at the provider, port 22 stays open. Then key-only sign-in and fail2ban protect it.

## Part 5: Acceptance check

**What happens:** At the end everything is checked once from start to finish. Only when every item holds is Vaulty done.

Sections A to C come after step 4.11 and before step 4.12, D after 4.12, E and F at the very end. Whatever was deselected in questions 4 to 8 is left out. At the start, copy the items of this part into `SETUP.md` and tick them off there. If something fails, fix it first, then check the section again. Only tell the user what they have to do or look at themselves, and the result at the end.

### A. From outside (checked by the AI, without signing in)

* `https://<address>/api/health` returns 200, the certificate is valid, `http://` redirects to `https://`.
* The responses carry the security headers from the Caddyfile (among them `Strict-Transport-Security`, `X-Frame-Options`) and the app's Content Security Policy, but no `Server` or `Via` headers.
* **404** for: `/_/`, `/api/collections/_superusers/auth-with-password`, the same via the collection ID instead of the name, `/api/settings`, `/api/backups`, `/api/logs`, `POST /api/tresor/setup`, the main domain and the bare server IP.
* **400** for an encoded slash in the path (e.g. `/api%2Fsettings`).
* Without signing in, `/api/collections/documents/records` and `/api/collections/users/records` return no data.
* Ports other than 22, 80 and 443 are closed from outside (e.g. 8090).
* With the outside watchdog: its last run by hand is green, after the final deployment.

### B. On the server (checked by the AI via SSH)

* `devuser.pb.js` is **not** in `/opt/tresor/pb_hooks`. This file is only for local tests and has no business on the server.
* Services are running: `tresor`, `caddy`, `fail2ban`, `nftables`, with mail import `tresor-mail`. `systemctl list-timers 'tresor*'` shows all chosen timers with their next run.
* No service has failed (`systemctl --failed`).
* The time zone is right (`timedatectl`). Automatic updates are on (`unattended-upgrades --dry-run` runs without errors).
* Permissions as in the ground rules of part 4. The secret files (`/etc/msmtprc`, `/etc/tresor-smtp.env`, `/etc/tresor-wachhund.env`, `rclone.conf`) are readable only by root.
* Run `tresor-wachhund` by hand: no report. healthchecks.io shows "up".

### C. With the user (on the device)

The user is needed here. Only tell them each time what to do and what they should see.

* **Phone:** open Vaulty from the home screen and unlock with Face ID or fingerprint.
* **Letters:** scan a letter and upload a PDF. The AI reads both, the search finds them, "Vaulty fragen" answers a question about them.
* **Redacting** (option A of question 3): add a letter with "Streng vertraulich", black out a spot on the phone, "Fertig". The AI reads the letter, the blacked-out spot is neither in the text nor in the details.
* **Computer:** unlock with Windows Hello or Touch ID. The letters from the phone are there.
* **Emergency code:** use it once as a test, e.g. sign in in a private browser window and open the vault with the emergency code. If the test device then shows up in the settings under devices, remove it there again.
* **Emails arrive** (in the inbox, not in spam): the watchdog's test email, the deadline reminder test, "Passwort vergessen".
* **Dead man's switch:** test mode run through completely once, the folder arrived at the test address. Then turn test mode off (otherwise it ends by itself after 24 hours).
* **Mail import:** a forwarded email appears as a letter.
* **Backup:** Einstellungen → Backup shows the last run without errors. The real restore from 4.9 worked, and only after that is the lock at 30 days.

### D. After closing SSH (checked by the AI)

* SSH on port 22 runs into nothing from outside, `https://<address>/api/health` still returns 200.

### E. Wrap-up

* **Test data gone:** move test letters to the trash (Papierkorb) and empty it, unless the user wants to keep them.
* **Secure the secrets, then clean up:** the values from `config/` belong in the user's password manager. Then delete the files, the server has everything it needs. Only the SSH key stays on the computer.
* **Emergency code:** the user confirms that the paper is kept in a safe place, not only digitally.
* **Paid:** server, domain and backup as far ahead as possible. Note in `SETUP.md` when what expires.
* **Finish `SETUP.md`:** all answers from the interview, address, server IP, providers, when what expires, where the credentials are kept (never the credentials themselves). It is the starting point for every later session (part 6).
* **Fill in `Docs/YEARLY-CHECK.md` and `Docs/CLOSING-THE-VAULT.md`:** both come with the package, with placeholders for providers, address and bucket. Enter the own values and strike what was deselected in questions 4 to 8.

### F. Security review (fresh session)

**What happens:** A fresh AI session checks the finished code once for serious security holes, without knowing this setup.

* **Why a fresh session:** you know the code from the build and overlook your own mistakes. A new session looks at it unbiased. Always recommend it. After rebuilds with effort high or very high (e.g. option 1 of question 2, several accounts) do not skip it. A review by multiple fresh sessions with different AI models is highly recommended, to find blind spots.
* **Tell the user:** open a new chat or session of the AI tool in the same Vaulty folder and paste the text below. Bring the result back here.
* **Tell the user beforehand, in your own words:** reviewers always will find something if you ask them to. Cases that need someone with full control of the server, or a chain of coincidences (several devices and tabs at the same time, one signing out, one changing the emergency code, a crash at exactly the wrong moment) are no reason to worry. Only what an outsider can really do counts.
* **The text to paste:**

  ```
  This is a review of my own code. Please only read and assess, do not change or run anything.
  The app is Vaulty, a private vault for my letters, for me alone, on my own server.
  Docs/BLUEPRINT.md explains how it works and which compromises are made on purpose
  (e.g. the AI provider sees the letters unless parts are blacked out, titles and deadlines
  are readable on the server).
  SETUP.md and "git diff" against the first commit show what was changed from the delivered
  version: look at those parts especially closely. Do not read config/, it holds access data.

  I only want serious errors. No finding is a good result: do not report something just to
  have something. A finding counts if, in normal use, it leads to one of these:
  - letters, the key, the emergency code or the AI key become readable for someone other than me
  - someone other than me gets into my account or my vault, or can change or delete letters
  - a letter or a setting is lost or silently overwritten, or I can no longer open my vault
  For every finding give the concrete sequence in the code: file and line, and step by step
  what happens.

  Do not report: cases that need full control of the server or one of my unlocked devices,
  several devices or tabs in the same second, chains of unrelated coincidences, "could in
  theory" without a concrete sequence, style and naming. At most 8 findings, the most
  important first.
  ```

* **If the other AI refuses:** some models turn down anything that sounds like a test of attacks. The text is therefore worded as a review of one's own code. If it still refuses, keep it that way and leave out words like attack or exploit, do not make it sharper.
* **After rebuilds with effort very high** (e.g. option 1 of question 2, several accounts), one review is not enough. Tell the user clearly at the end: such changes must be checked thoroughly, in several review rounds, ideally with different AI models, and additionally with a real test of attacks against a local copy of the app (never against the real server). Most AI models refuse such a test; you then have to adapt the task several times or split it into smaller parts. In the original project Claude Opus mostly carried out such tests without objection.
* **Judge the result together with the user:** check every finding in the code. Fix what is real (test locally, deploy as in 6.3, then mark it in `SETUP.md`), and explain briefly why the rest does not apply.
* **Finally tell the user briefly** what is now due regularly: a short look once a month, the yearly check once a year (part 6).

## Part 6: Operation

**What happens:** Vaulty is running. This part applies to every later session: changing something, deploying, regular checks, and what to do when something happens.

### 6.1 Every later session

* First read `SETUP.md` (answers, values, state), then the relevant section of this blueprint.
* Discuss bigger changes with the user first, then build. Small text and design fixes directly.
* Add whatever changes to `SETUP.md`.

### 6.2 Changing something and testing locally

**What happens:** Changes are tried on the computer first, only then do they go onto the server.

* **Local test instance:** put PocketBase 0.40.6 for the computer into the Vaulty folder (on Windows `pocketbase.exe`). `Start Vaulty.cmd` starts it at `http://localhost:8090` (not `127.0.0.1`, otherwise passkeys do not work) with `TRESOR_DEV=1`. Then `pb_hooks/devuser.pb.js` takes effect: emails end up as files in `pb_data/dev-mails/` instead of being sent. On Mac and Linux run the same command from that file by hand.
* On Windows the local PocketBase does not reload changed hooks by itself: restart it after changes to `pb_hooks` or `pb_migrations`.
* The local instance has its own data in `pb_data`, separate from the server. Delete test accounts and test letters afterwards.
* `cd web; npm test` must pass, then `npm run build`.

### 6.3 Deploying

**What happens:** The user opens SSH briefly, the AI deploys the change and checks it, then the user closes SSH again.

* Ask the user to open port 22 in the provider's firewall.
* **With the outside watchdog:** commit the new build (`pb_public`) and push it to the user's private GitHub repository before deploying, or right away afterwards. Otherwise its next daily run reports the difference.
* **App, hooks, migrations in a single SSH call:** stop the service `tresor`, replace the folders `pb_hooks` (without `devuser.pb.js`), `pb_migrations` and `pb_public` completely (so that deleted files disappear), set permissions, start the service, `tresor-wachhund --accept`. If the hourly watchdog runs between deploying and `--accept`, it sends an alarm email.
* **Caddyfile changed:** `caddy validate`, then `systemctl restart caddy` (no `reload`).
* **Scripts or units changed:** check for LF, copy to `/usr/local/sbin` or `/etc/systemd/system`, `systemctl daemon-reload`, then `tresor-wachhund --accept`. After a restart of `tresor-mail` wait for a fresh `pb_data/mail-import/last-ok`.
* **Check from outside:** the live page loads the new `index-….js` from the fresh build. `/api/health` returns 200.
* Ask the user to close port 22 again, then check from outside: SSH runs into nothing.
* The watchdog reports every SSH sign-in by notice email within the next hour. After your own maintenance that is expected; tell the user beforehand.

### 6.4 Updates

* **Debian and Caddy** update themselves (4.3, 4.6). Necessary reboots happen at 04:00 at night.
* **PocketBase** does not update itself, the version is deliberately fixed. An update is a step of its own: read the changes of the new version, test locally (all tests, a few letters), then deploy the new file as in 6.3 and `--accept`.
* **The app's packages** (`web/package.json`) only change when someone changes them. Do not update them without a reason, and always run all tests afterwards.

### 6.5 Regularly

* **Once a month, 2 minutes:** open an old letter, check under Einstellungen → Backup that last night's backup is there without errors. Procedure in `Docs/YEARLY-CHECK.md`.
* **Once a year, the yearly check:** the email comes on the day of the setup with the checklist. It includes the real restore test as in 4.9; `Docs/YEARLY-CHECK.md` has the exact procedure for the AI.
* **Paying:** renew server, domain and backup in time. When a credit card expires, enter the new one at all providers.

### 6.6 When something happens

* **Email from the watchdog:** the user gives the AI the text. An SSH sign-in right after your own maintenance is harmless. **Changed files without your own deployment are serious:** do not wave them through with `--accept`, first look at what changed.
* **Email from GitHub, "Outside watchdog" failed:** the log names the file or header. First check whether the last build was simply not pushed (then push it and run the workflow again by hand). If the pushed code matches what was deployed and the server still differs, treat it like changed files without your own deployment: serious.
* **Alarm from healthchecks.io:** the server no longer reports. Check in the provider's customer panel whether it is running, and restart it there.
* **Device lost or stolen:** remove it in the app under the settings for devices, change the password.
* **Password forgotten:** "Passwort vergessen" on the sign-in page.
* **Emergency code lost, devices still there:** create a new one in the app and write it down. The old one then stops working.
* **SSH key gone or locked out:** enter a new key through the provider's rescue system (4.3).
* **Server broken or cancelled:** set up a new server according to part 4 (4.3, 4.4, 4.6, 4.7, 4.9 to 4.11). Instead of a new account (4.5) and new keys (4.8), the content of the last backup comes back: open the box with the emergency code as in 4.9, deploy the content of `tresor.tar` as `/opt/tresor/pb_data` (owner `tresor`), start the service. Point the DNS record to the new IP. Because the address stays the same, the passkeys keep working.

### 6.7 Dissolving the vault

* Anyone who no longer wants Vaulty follows `Docs/CLOSING-THE-VAULT.md`. The order there matters: first turn off the dead man's switch, otherwise the emergency folder goes out while the server is still running.

## Part 7: Pitfalls

Traps the original project has already stepped into. Only for you; only tell the user about one when it is actually hitting. Whatever is already in parts 4 to 6 is only repeated briefly here.

### 7.1 Server and deployment

* **Caddy matchers:** different kinds of match (e.g. `path` and `path_regexp`) in one block apply together (AND), not as alternatives. That is why the Caddyfile has separate blocks. In the original, this left the administration open for a few minutes at the first start.
* **Reloading Caddy:** `reload` does not work (`admin off`), always `caddy validate` and then `systemctl restart caddy`.
* **Allowlist under `/api`:** Caddy only lets through the paths listed in the Caddyfile. A new path of the app works locally but returns 404 on the server. Add new paths there.
* **Collection IDs:** PocketBase derives them from type and name of the collection, they are the same on every installation. The allowlist names the ID of the letters collection (`pbc_3332084752`). Anyone renaming that collection must adapt the ID there.
* **Watchdog after deploying:** `--accept` in the same SSH call, otherwise an alarm email comes. With the outside watchdog also push the new `pb_public`, otherwise its next daily run fails.
* **Line endings:** server scripts need LF. Python helper scripts on Windows write CRLF, and Git can turn files into CRLF on checkout.
* **The admin setup link** expires after a short time. `systemctl restart tresor` creates a new one.
* **fail2ban on Debian 13** sees no failed attempts without `journalmatch = _SYSTEMD_UNIT=ssh.service` (4.3).
* **A briefly hanging SSH connection** ("Connection reset") is not necessarily fail2ban. In the original it went away by itself after minutes. Look first, then tinker with fail2ban.
* **netcup firewall:** after your own rules it allows everything else, so UDP is not blocked there. The firewall on the server takes care of that. The default rule "Mail block" blocks sending mail through port 465.
* **Changing the address** means new passkeys: they are tied to the address. All devices then have to be unlocked again with the emergency code.

### 7.2 Email

* **A new domain lands in spam,** even when SPF, DKIM and DMARC are correct. The emergency folder in particular looks like fraud to spam filters (unknown sender, banks, numbers). Send the dead man's switch test mode to an outside address and check the spam folder.
* **SPF at STRATO** is not on by itself, it has to be turned on in the DNS settings.
* **Mail import:** only normal forwarding from your own mailbox is accepted. Automatic forwarding rules and "redirect" keep the outside sender and end up in the folder "Vaulty-abgelehnt".
* **Errors with the app's own emails** ("Passwort vergessen") are in `pb_data/auxiliary.db`, table `_logs`.

### 7.3 Backup

* **A COMPLIANCE lock** cannot be shortened, not even by the account owner. That is why you test with 1 day first and set 30 days only after the real restore.
* **Without "Backup einschalten" in the app** the script stops. That is intended: it never uploads anything unlocked.
* **The opened box** (`tresor.tar` and the unpacked folder) has no outer lock: account, titles and deadlines are readable. Delete it after every test.
* **If the restore fails with the correct emergency code,** that is a serious finding: report it immediately, delete nothing. The backups of the last 30 days are locked and stay.

### 7.4 Changing code

* **New fields** must be on the server's list, otherwise it rejects them: for letters and vault `onlyKeys` in `pb_hooks/stempel.pb.js`, for the emergency folder `KEYS` in `pb_hooks/lib/notfall.js`.
* **Changes to letters** need the header `X-Tresor-Stand` (protection against simultaneous changes on two devices). In record hooks, headers come from `e.requestInfo().headers`.
* **Every change needs the stamp.** With the password alone nothing can be changed on the server, not even while testing.
* **iPhone:** `takePhoto()` with options fails, without options it works. Safari only allows passkey calls directly after a tap: they must be the first step in the click handler.
* **iPhone as a web app from the home screen:** no address bar, so a test page needs a link in the app. Camera permission and sign-in there are separate from Safari.

### 7.5 Testing locally

* **`localhost`, not `127.0.0.1`:** passkeys do not work under an IP address.
* **Changed hooks** are not reloaded by the local PocketBase on Windows: restart it.
* **Copies of the local instance** (e.g. for a replacement vault) must be started with `--automigrate=false`, otherwise PocketBase writes migration files into the Vaulty folder.
* **Sign-in brake:** 10 sign-ins per 5 minutes and IP, then error 429. Keep it in mind with many test runs. Restarting the local PocketBase resets the brakes.
* **Checking the server rules:** `web/tools/servertest-stempel.ts` against the local instance (instructions at the top of the file), never against the real server. Needs a fresh test account every time.
* **Windows quirks:** `sqlite3` prints `\r` at the end of lines. Bash heredocs swallow backslashes and break German quotation marks; better change files with an editing tool. On German Windows `netstat` writes "ABHÖREN" instead of "LISTENING": use `Get-NetTCPConnection` for open ports.

