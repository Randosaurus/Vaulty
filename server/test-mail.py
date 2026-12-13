#!/usr/bin/python3
"""Exercise IMAP ordering and retries without a live mailbox."""

import importlib.machinery
import importlib.util
from pathlib import Path
import base64
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


loader = importlib.machinery.SourceFileLoader("tresor_mail", str(Path(__file__).with_name("tresor-mail")))
spec = importlib.util.spec_from_loader(loader.name, loader)
mail = importlib.util.module_from_spec(spec)
loader.exec_module(mail)


class MockMailbox:
    def __init__(self):
        self.calls = []
        self.fail_expunge = False

    def fetch(self, uids, fields):
        self.calls.append("FETCH")
        return {uids[0]: {b"RFC822.SIZE": 4} if fields == ["RFC822.SIZE"] else {b"BODY[]": b"test"}}

    def add_flags(self, uids, flags, silent=False):
        self.calls.append("STORE")

    def uid_expunge(self, uids):
        self.calls.append("EXPUNGE")
        if self.fail_expunge:
            raise RuntimeError("Expunge failed")

    folders = set()
    can_move = True

    def folder_exists(self, name):
        return name in self.folders

    def create_folder(self, name):
        self.calls.append("CREATE " + name)
        self.folders = self.folders | {name}

    def has_capability(self, name):
        return name == "MOVE" and self.can_move

    def move(self, uids, folder):
        self.calls.append("MOVE " + folder)

    def copy(self, uids, folder):
        self.calls.append("COPY " + folder)


class MailImportTests(unittest.TestCase):
    def setUp(self):
        self.box = MockMailbox()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.spool = Path(tmp.name)
        folder_sync = patch.object(mail, "sync_folder")
        folder_sync.start()
        self.addCleanup(folder_sync.stop)
        sender_check = patch.object(mail, "trusted_signature", return_value=b"test-signature")
        sender_check.start()
        self.addCleanup(sender_check.stop)

    def run_import(self, still_enabled=lambda: True):
        return mail.import_message(self.box, 42, self.spool, "recipient", "mail@example.test",
                                   {"allowed@example.test"}, still_enabled)

    def test_change_during_verification_keeps_mail_in_inbox(self):
        self.assertIsNone(self.run_import(lambda: False))
        self.assertEqual(self.box.calls, ["FETCH", "FETCH"])
        self.assertEqual(list(self.spool.iterdir()), [])

    def test_only_deletes_after_encrypted_packet_exists(self):
        def lock(raw, file, key):
            self.assertEqual(self.box.calls, ["FETCH", "FETCH"])
            self.assertEqual(raw, b"test")
            file.write_bytes(b"encrypted")

        with patch.object(mail, "lock_message", side_effect=lock):
            self.run_import()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "STORE", "EXPUNGE"])
        self.assertEqual(len(list(self.spool.glob("*.verified.age"))), 1)

    def test_encryption_failure_keeps_message_in_inbox(self):
        with patch.object(mail, "lock_message", side_effect=OSError):
            with self.assertRaises(OSError):
                self.run_import()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH"])

    def test_retry_does_not_store_message_twice(self):
        def lock(_raw, file, _key):
            file.write_bytes(b"encrypted")

        self.box.fail_expunge = True
        with patch.object(mail, "lock_message", side_effect=lock) as encrypt:
            with self.assertRaises(RuntimeError):
                self.run_import()
            self.box.calls.clear()
            self.box.fail_expunge = False
            self.run_import()
            encrypt.assert_called_once()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "STORE", "EXPUNGE"])

    def test_imported_receipt_prevents_duplicate_after_failed_imap_delete(self):
        item = mail.message_id("mail@example.test", b"test-signature")
        (self.spool / (item + ".done")).touch()
        self.run_import()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "STORE", "EXPUNGE"])

    def run_rejected(self):
        # The owner spool lives inside mail-import/, the log of refused mails next to it.
        self.spool = self.spool / "owner"
        self.spool.mkdir()
        with patch.object(mail, "trusted_signature", return_value=None):
            self.assertFalse(self.run_import())
        return (self.spool.parent / "rejected").read_text(encoding="ascii").splitlines()

    def test_unverified_mail_is_moved_aside_logged_and_never_stored(self):
        lines = self.run_rejected()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "CREATE Vaulty-abgelehnt", "MOVE Vaulty-abgelehnt"])
        self.assertEqual(list(self.spool.iterdir()), [])
        self.assertEqual(len(lines), 1)
        self.assertRegex(lines[0], r"^\d+ an$")  # the mock mail has no To header at all

    def test_unverified_mail_without_move_support_is_copied_then_deleted(self):
        self.box.can_move = False
        self.box.folders = {"Vaulty-abgelehnt"}
        self.run_rejected()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "COPY Vaulty-abgelehnt", "STORE", "EXPUNGE"])

    def test_too_big_mail_is_moved_aside_without_loading_it(self):
        self.spool = self.spool / "owner"
        self.spool.mkdir()
        self.box.fetch = lambda uids, fields: (self.box.calls.append("FETCH"), {uids[0]: {b"RFC822.SIZE": mail.MAX_MESSAGE + 1}})[1]
        self.assertFalse(self.run_import())
        self.assertEqual(self.box.calls, ["FETCH", "CREATE Vaulty-abgelehnt", "MOVE Vaulty-abgelehnt"])
        lines = (self.spool.parent / "rejected").read_text(encoding="ascii").splitlines()
        self.assertRegex(lines[0], r"^\d+ groesse$")

    def test_dns_failure_keeps_mail_for_later(self):
        with patch.object(mail, "trusted_signature", side_effect=mail.CheckLater):
            with self.assertRaises(mail.CheckLater):
                self.run_import()
        self.assertEqual(self.box.calls, ["FETCH", "FETCH"])  # neither moved nor deleted
        self.box.search = lambda criteria: [1]
        with patch.object(mail, "import_message", side_effect=mail.CheckLater):
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True), 1)

    def test_refused_mail_is_not_a_problem_but_imap_errors_are(self):
        self.box.search = lambda criteria: [1, 2]
        with patch.object(mail, "import_message", return_value=False):
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True), 0)
        with patch.object(mail, "import_message", side_effect=OSError):
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True), 2)

    @staticmethod
    def imports_new(*args):
        args[8]()  # on_new: the counter is written by import_message itself, before deleting
        return True

    def test_at_most_twenty_mails_a_day_the_rest_waits(self):
        self.box.search = lambda criteria: list(range(1, 21))
        with patch.object(mail, "import_message", side_effect=self.imports_new) as imp:
            mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, today="2026-12-06")
            mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, today="2026-12-06")
            self.assertEqual(imp.call_count, 20)
            mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, today="2026-12-07")
            self.assertEqual(imp.call_count, 40)
        (self.spool / ".imported-today").write_text("2026-12-08 19\n", encoding="ascii")
        with patch.object(mail, "import_message", return_value=False) as imp:  # refused mails do not count
            mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, today="2026-12-08")
            self.assertEqual(imp.call_count, 20)
        self.assertEqual(mail.imported_today(self.spool, "2026-12-08"), 19)

    def test_counter_is_written_before_delete_and_replays_do_not_count(self):
        calls_at_count = []
        with patch.object(mail, "lock_message", side_effect=lambda raw, file, key: file.write_bytes(b"x")):
            self.assertTrue(mail.import_message(self.box, 42, self.spool, "recipient", "mail@example.test",
                                                {"allowed@example.test"}, lambda: True,
                                                on_new=lambda: calls_at_count.append(list(self.box.calls))))
            self.assertEqual(calls_at_count, [["FETCH", "FETCH"]])  # neither flagged nor expunged yet
            # The same signed mail again (replay): stored already, so no new letter and no count.
            self.assertFalse(mail.import_message(self.box, 43, self.spool, "recipient", "mail@example.test",
                                                 {"allowed@example.test"}, lambda: True,
                                                 on_new=lambda: calls_at_count.append("again")))
        self.assertEqual(len(calls_at_count), 1)

    def test_unreadable_mail_is_refused_once(self):
        self.spool = self.spool / "owner"
        self.spool.mkdir()
        with patch.object(mail, "trusted_signature", side_effect=mail.Unreadable):
            self.assertFalse(self.run_import())
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "CREATE Vaulty-abgelehnt", "MOVE Vaulty-abgelehnt"])
        lines = (self.spool.parent / "rejected").read_text(encoding="ascii").splitlines()
        self.assertRegex(lines[0], r"^\d+ unlesbar$")

    def test_check_later_at_most_a_day_then_refused(self):
        self.spool = self.spool / "owner"
        self.spool.mkdir()
        with patch.object(mail, "trusted_signature", side_effect=mail.CheckLater):
            with self.assertRaises(mail.CheckLater):
                self.run_import()
            self.assertEqual(self.box.calls, ["FETCH", "FETCH"])  # kept in the inbox
            digest = mail.hashlib.sha256(b"test").hexdigest()[:32]
            first = int(mail.time.time()) - mail.CHECK_LATER_LIMIT - 1  # first tried more than a day ago
            (self.spool / ".check-later").write_text(f"{digest} {first}\n", encoding="ascii")
            self.box.calls.clear()
            self.assertFalse(self.run_import())
        self.assertEqual(self.box.calls, ["FETCH", "FETCH", "CREATE Vaulty-abgelehnt", "MOVE Vaulty-abgelehnt"])
        lines = (self.spool.parent / "rejected").read_text(encoding="ascii").splitlines()
        self.assertRegex(lines[0], r"^\d+ pruefung$")
        self.assertEqual((self.spool / ".check-later").read_text(encoding="ascii"), "")  # forgotten again

    def test_stuck_mails_never_block_older_ones(self):
        self.box.search = lambda criteria: list(range(1, 31))  # 30 hits, the newest 20 cannot be checked
        tried = []

        def attempt(box, uid, *args):
            tried.append(uid)
            if uid > 10:
                raise mail.CheckLater()
            return False

        retry_at = {}
        with patch.object(mail, "import_message", side_effect=attempt):
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, retry_at=retry_at), 20)
            self.assertEqual(tried, list(range(30, 10, -1)))
            tried.clear()
            # Next round: the 20 stuck ones wait for their retry, the 10 older ones get their turn.
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True, retry_at=retry_at), 20)
            self.assertEqual(tried, list(range(10, 0, -1)))

    def test_one_crashing_mail_does_not_stop_the_round(self):
        self.box.search = lambda criteria: [1, 2, 3]
        with patch.object(mail, "import_message", side_effect=[False, IndexError("parser"), False]) as imp:
            self.assertEqual(mail.poll(self.box, self.spool, "key", "a", {"x"}, lambda: True), 1)
            self.assertEqual(imp.call_count, 3)

    def test_rejection_reason(self):
        to_vault = b"From: a@example.test\r\nTo: Other <x@example.test>, mail@example.test\r\n\r\nHi"
        cc_vault = b"From: a@example.test\r\nTo: x@example.test\r\nCc: mail@example.test\r\n\r\nHi"
        self.assertEqual(mail.rejection_reason(to_vault, "Mail@Example.test"), "signatur")
        self.assertEqual(mail.rejection_reason(cc_vault, "mail@example.test"), "an")

    def test_mailbox_without_required_capabilities_is_rejected(self):
        self.box.capabilities = lambda: (b"IMAP4REV1", b"IDLE")
        with self.assertRaises(RuntimeError):
            mail.watch_mailbox(self.box, self.spool, None, ("owner", "recipient", {"allowed@example.test"}), "mail@example.test", "token")
        self.assertEqual(self.box.calls, [])

    def test_idle_ignores_flags_then_wakes_immediately_on_arrival(self):
        self.box.idle = lambda: self.box.calls.append("IDLE")
        self.box.idle_done = lambda: self.box.calls.append("DONE")
        events = iter([[(7, b"FETCH", (b"FLAGS",))], [(8, b"EXISTS")]])
        self.box.idle_check = lambda timeout: next(events)
        self.assertTrue(mail.wait_for_mail(self.box, 120, lambda: True, lambda: self.box.calls.append("tick")))
        self.assertEqual(self.box.calls, ["IDLE", "tick", "tick", "DONE"])

    def test_idle_disconnect_and_disable_release_the_mailbox(self):
        self.box.idle = lambda: self.box.calls.append("IDLE")
        self.box.idle_done = lambda: self.box.calls.append("DONE")
        self.box.idle_check = lambda timeout: [(b"BYE", b"Disconnected")]
        with self.assertRaises(ConnectionError):
            mail.wait_for_mail(self.box, 120, lambda: True, lambda: None)
        self.assertFalse(mail.wait_for_mail(self.box, 120, lambda: False, lambda: None))
        self.assertEqual(self.box.calls, ["IDLE", "DONE", "IDLE", "DONE"])

    def test_allowed_senders_share_one_mailbox_search(self):
        self.assertEqual(mail.sender_search({"approved@gmail.com", "work@example.test"}), [
            "OR", "OR", "FROM", "approved@gmail.com", "FROM", "approved@googlemail.com", "FROM", "work@example.test",
        ])

    def test_read_sender_list_then_disable_import(self):
        # The settings come from PocketBase's local address (Prüfrunde 3, C1), never from the database.
        owner, key = "a" * 15, "age1" + "q" * 58
        config = {"enabled": True, "owner": owner, "key": key,
                  "senders": ["A@googlemail.com", "work@example.test"], "sender": "A@googlemail.com"}
        self.assertEqual(mail.recipient(config), (owner, key, frozenset({"a@gmail.com", "work@example.test"})))
        self.assertEqual(mail.recipient({**config, "senders": None}), (owner, key, frozenset({"a@gmail.com"})))
        self.assertIsNone(mail.recipient({"enabled": False}))
        with self.assertRaises(ValueError):
            mail.recipient({"enabled": True, "error": "mehrere"})
        with self.assertRaises(ValueError):
            mail.recipient({**config, "key": "age1kaputt"})
        with self.assertRaises(ValueError):
            mail.recipient({**config, "senders": ["kein-name"]})

    @unittest.skipUnless(shutil.which("age") and shutil.which("age-keygen"), "age CLI not installed")
    def test_age_cli_round_trip(self):
        private_key = self.spool / "private"
        subprocess.run(["age-keygen", "-o", str(private_key)], check=True, stderr=subprocess.DEVNULL)
        public_key = subprocess.check_output(["age-keygen", "-y", str(private_key)], text=True).strip()
        packet = self.spool / "mail.age"
        mail.lock_message(b"Original message", packet, public_key)
        self.assertNotIn(b"Original message", packet.read_bytes())
        self.assertEqual(
            subprocess.check_output(["age", "-d", "-i", str(private_key), str(packet)]),
            b"Original message",
        )


@unittest.skipUnless(importlib.util.find_spec("dkim") and shutil.which("openssl"), "DKIM and OpenSSL required")
class SenderTests(unittest.TestCase):
    def test_real_signatures_for_the_allowed_sender_and_recipient(self):
        import dkim

        with tempfile.TemporaryDirectory() as temp:
            private = Path(temp) / "key.pem"
            # dkimpy wants PKCS#1 with LF line ends; OpenSSL 3 writes PKCS#8, on Windows also with CRLF.
            subprocess.run(["openssl", "genrsa", "-traditional", "-out", str(private), "1024"], check=True, stderr=subprocess.DEVNULL)
            private.write_bytes(private.read_bytes().replace(b"\r\n", b"\n"))
            public = subprocess.check_output(
                ["openssl", "rsa", "-in", str(private), "-pubout", "-outform", "DER"], stderr=subprocess.DEVNULL
            )
            dns = lambda name, **_: b"v=DKIM1; k=rsa; p=" + base64.b64encode(public)
            body = b"From: User <approved@googlemail.com>\r\nTo: mail@example.test\r\nSubject: Test\r\n\r\nAttachment data\r\n"
            opts = {"selector": b"vaultytest", "domain": b"gmail.com", "privkey": private.read_bytes()}
            signed = dkim.sign(body, include_headers=[b"from", b"to", b"subject"], **opts) + body
            senders = {"approved@gmail.com", "work@example.test"}
            check = lambda raw, allowed=senders, to="mail@example.test": mail.trusted_signature(raw, allowed, to, dns)
            self.assertIsNotNone(check(signed))
            self.assertIsNone(check(body))
            self.assertIsNone(check(signed, {"different@gmail.com", "work@example.test"}))
            work_body = body.replace(b"approved@googlemail.com", b"work@example.test")
            work_signature = dkim.sign(work_body, b"vaultytest", b"example.test", private.read_bytes(),
                                       include_headers=[b"from", b"to", b"subject"])
            self.assertIsNotNone(check(work_signature + work_body))
            self.assertIsNone(check(signed, to="elsewhere@example.test"))
            self.assertIsNone(check(signed.replace(b"Attachment data", b"Changed content")))
            self.assertIsNone(check(b"From: approved@googlemail.com\r\n" + signed))
            unsigned_to = dkim.sign(body, include_headers=[b"from", b"subject"], **opts) + body
            self.assertIsNone(check(unsigned_to))
            with_length = dkim.sign(body, include_headers=[b"from", b"to"], length=True, **opts) + body
            self.assertIsNone(check(with_length))

            # Attacker signs validly with his own domain and hides "d=gmail.com" in an RFC 2047 word
            # (here in i=, which comes after d= in the header). Python's header decoding would read
            # d=gmail.com, dkimpy verifies d=evil.example: must be refused.
            evil = {"selector": b"vaultytest", "domain": b"evil.example", "privkey": private.read_bytes()}
            hidden = b"=?utf-8?q?=3B_d=3Dgmail.com=3B_x=3D?=@evil.example"
            tricked = dkim.sign(body, include_headers=[b"from", b"to", b"subject"], identity=hidden, **evil) + body
            self.assertTrue(dkim.verify(tricked, dnsfunc=dns), "the attacker's own signature must be valid")
            self.assertIsNone(check(tricked))
            # Valid signature of a foreign domain plus a broken one for gmail.com: refused.
            foreign = dkim.sign(body, include_headers=[b"from", b"to", b"subject"], **evil)
            broken = dkim.sign(body.replace(b"Attachment data", b"Other"), include_headers=[b"from", b"to", b"subject"], **opts)
            self.assertIsNone(check(broken + foreign + body))
            self.assertIsNone(check(foreign + broken + body))
            # A real gmail signature next to a foreign one still counts.
            self.assertIsNotNone(check(foreign + signed))

            # DNS failure while checking: not a wrong signature, the mail is kept for later.
            def dns_down(name, **_):
                raise TimeoutError("DNS timeout")
            with self.assertRaises(mail.CheckLater):
                mail.trusted_signature(signed, senders, "mail@example.test", dns_down)

            # Prüfrunde 3, A2: prepared mails must be refused once, never crash or wait forever.
            with self.assertRaises(mail.Unreadable):  # a header line without a valid name (dkimpy)
                check(signed.replace(b"Subject: Test", b"Subject: Test\r\nX Bad Header: hallo"))
            with self.assertRaises(mail.Unreadable):  # a strange From (Python's own parser)
                check(signed.replace(b"From: User <approved@googlemail.com>", b"From: , :approved@googlemail.com"))
            long_selector = dkim.sign(body, b"s" * 70, b"gmail.com", private.read_bytes(),
                                      include_headers=[b"from", b"to", b"subject"]) + body
            self.assertIsNone(mail.trusted_signature(long_selector, senders, "mail@example.test", dns_down))
            # Subject must be signed; the headers that shape the letter only once.
            no_subject = dkim.sign(body, include_headers=[b"from", b"to"], **opts) + body
            self.assertIsNone(check(no_subject))
            self.assertIsNone(check(b"Subject: Other\r\n" + signed))
            self.assertIsNone(check(b"Content-Type: text/html\r\n" + signed.replace(b"Subject: Test", b"Subject: Test\r\nContent-Type: text/plain")))

            # Prüfrunde 5: a stranger's own, validly signed gmail mail with the owner's From and the Tresor's To
            # in front, separated only by lone CRs. Python's parser read those as the sender, dkimpy checked the
            # stranger's signature: both passed. Headers with a lone CR (or CRLF mixed with lone LF) are refused.
            stranger = b"From: Fremder <stranger@gmail.com>\r\nTo: stranger@example.org\r\nSubject: Rechnung\r\n\r\nText\r\n"
            stranger_signed = dkim.sign(stranger, include_headers=[b"from", b"to", b"subject"], **opts) + stranger
            self.assertTrue(dkim.verify(stranger_signed, dnsfunc=dns), "the stranger's own signature must be valid")
            crafted = b"X-Note: a\rFrom: Owner <approved@gmail.com>\rTo: mail@example.test\r\nX-End: b\r\r\n" + stranger_signed
            with self.assertRaises(mail.Unreadable):
                check(crafted)
            with self.assertRaises(mail.Unreadable):
                check(b"X-Note: a\n" + signed)
            # Only the headers count: a lone CR in the text of the mail itself does not.
            self.assertEqual(mail.header_part(b"A: 1\r\nB: 2\r\n\r\nbody\rmore"), b"A: 1\r\nB: 2\r\n")

    def test_dns_outage_keeps_mail_for_later_with_real_dkimpy(self):
        import dkim
        import dns.resolver

        # dkimpy's own lookup turns this into "no key" or a failed check, i.e. a refused real mail (A3).
        unreachable = dns.resolver.Resolver(configure=False)
        unreachable.nameservers = ["192.0.2.1"]  # TEST-NET, never answers
        with patch.object(dns.resolver, "default_resolver", unreachable):
            with self.assertRaises(mail.DnsTrouble):
                mail.dkim_txt(b"vaultytest._domainkey.gmail.com.", timeout=1)
            body = b"From: approved@gmail.com\r\nTo: mail@example.test\r\nSubject: Test\r\n\r\nHi\r\n"
            signature = (b"DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=gmail.com; s=vaultytest;"
                         b" h=from:to:subject; bh=AAAA; b=AAAA\r\n")
            original = dkim.DKIM.__init__
            with patch.object(dkim.DKIM, "__init__", lambda self, *a, **k: original(self, *a, **{**k, "timeout": 1})):
                with self.assertRaises(mail.CheckLater):
                    mail.trusted_signature(signature + body, {"approved@gmail.com"}, "mail@example.test")


if __name__ == "__main__":
    unittest.main()
