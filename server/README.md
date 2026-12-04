# Shelduck's service

What the app talks to at `https://shelduck.awizz.space/api`: signing in with GitHub, settings synced through an account, usage counts from people who said yes, and the extensions registry. Node 22 or later, no dependencies: the data is in one SQLite file (`node:sqlite`).

```sh
GITHUB_CLIENT_ID=… ADMINS=your-login node index.mjs   # listens on 127.0.0.1:8787
node --test app.test.mjs
```

What it keeps, and nothing more:

- for an account: the GitHub id, login and avatar address, session tokens (hashed), and the settings you sync. Signing in uses GitHub's device flow from here, so the GitHub token never reaches the app and isn't stored. Deleting the account deletes all of it, extensions included.
- for usage: counts per day of the version, system, processor, language and the features turned on, added up so that nothing ties two reports together or to anyone. No address, machine or command is kept.
- for extensions: what their authors publish, how many times each was installed, and the reports people send.
