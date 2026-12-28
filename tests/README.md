# Tests

`npm test` runs everything. Every test uses throwaway copies of the local database; nothing here touches the live app.

| Command | What it checks |
| --- | --- |
| `npm run test:security` | Sign-in, who may do what, sessions, secrets |
| `npm run test:unit` | Small rules: GST type, rental days, Excel import |
| `npm run test:db` | Two people at once, a save that breaks half way, bill numbers without gaps |
| `npm run test:billing` | Bills, edits, payments, statements, reports, one press = one save |
| `npm run test:e2e` | The real app in a browser on phone, small phone, two sizes of tablet (both ways) and computer. Run `npm run build` first |

`first-version/` holds 12 test files of the first version of the app (data in a file, not in the database). They call
functions that no longer exist, so they are kept only to look things up. Do not run them: three of them sign in to
whatever runs on port 3000 and change passwords there.
