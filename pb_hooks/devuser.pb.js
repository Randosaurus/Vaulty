/// <reference path="../pb_data/types.d.ts" />

// Development only, and only with TRESOR_DEV=1 (set by "Start Vaulty.cmd"). Should this file ever be
// deployed by mistake, the server still sends its mails normally (Prüfrunde 2, A14).
if ($os.getenv("TRESOR_DEV") === "1") {
  // Development helper: creates/updates a separate test login (does not touch the owner's account).
  //   pocketbase.exe tresor-dev-user <email> <password>
  $app.rootCmd.addCommand(
    new Command({
      use: "tresor-dev-user",
      short: "Create or update a separate test login for development",
      run: (cmd, args) => {
        if (!args || args.length !== 2) {
          console.log("usage: pocketbase tresor-dev-user <email> <password>");
          return;
        }
        let user;
        try {
          user = $app.findAuthRecordByEmail("users", args[0]);
        } catch (err) {
          user = new Record($app.findCollectionByNameOrId("users"));
          user.setEmail(args[0]);
        }
        user.setPassword(args[1]);
        user.setVerified(true);
        $app.save(user);
        console.log("test login saved: " + args[0]);
      },
    })
  );

  // Local only (never deployed): mails are not sent but written to pb_data/dev-mails/ as JSON,
  // so tests can read the links (Anmeldeadresse ändern, Passwort vergessen).
  onMailerSend((e) => {
    const dir = $app.dataDir() + "/dev-mails";
    $os.mkdirAll(dir, 0o755);
    const m = e.message;
    const to = (m.to || []).map((a) => a.address);
    $os.writeFile(dir + "/" + Date.now() + ".json", JSON.stringify({ to, subject: m.subject, html: m.html }), 0o644);
  });
}
