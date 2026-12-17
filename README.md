# RecruitMail Automator

Finds open jobs at Infopark and Technopark Kerala that match your keywords, then emails the recruiters with the right resume attached. React + Vite frontend, Express API.

## Run locally

Needs [Node.js](https://nodejs.org/) 20.19 or newer.

```bash
npm install
cp .env.example .env   # then fill in GMAIL_ADDRESS and GMAIL_APP_PASSWORD
npm run dev
```

Open http://localhost:5173. The API runs inside the dev server, so there is nothing else to start. Job search works without the Gmail settings; only sending needs them.

`GMAIL_APP_PASSWORD` is a [Gmail App Password](https://myaccount.google.com/apppasswords), not your login password. `.env` is ignored by Git; never commit it.

## How job search works

- Reads every page of both portals and keeps jobs that are still open.
- Matches keywords against the job title as whole words. Spelling variants such as "Full-Stack", "Front End" and "React.js" count as the same keyword.
- Leaves out senior, lead, principal, architect and manager roles.
- Shows the matches for review. Nothing is sent until you press **Send**. Jobs you have already emailed are remembered in your browser and skipped.

Keywords, templates and resume names are in `shared/profiles.js`. Resumes are in `public/`.

## Deploy from GitHub

| | GitHub Pages | Vercel |
|---|---|---|
| Job search | List refreshed every morning | Live |
| Sending | Opens in Gmail; you attach the resume | One click, resume attached |
| Server settings | None | Three environment variables |

### GitHub Pages

1. Push this project to the `main` branch of a GitHub repository.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In **Actions**, run **Deploy to GitHub Pages**. It also runs on every push and daily at about 8 AM India time.

GitHub pauses scheduled runs after 60 days without activity in a public repository; re-enable them from the Actions tab.

### Vercel

1. Import the GitHub repository in Vercel.
2. Add `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD` and `APP_ACCESS_KEY` under **Settings > Environment Variables**.
3. Deploy. If you add or change a setting later, redeploy for it to take effect.
4. Open the site, type the access key, and press **Check Gmail connection**. It signs in without sending anything.

If sending is off, the site names the settings that are missing.

`APP_ACCESS_KEY` is a long random password you choose. Sending stays off until it is set, because otherwise anyone who finds the site could send email from your account.

## Privacy

Everything in `public/` can be downloaded by anyone who opens the site, and the templates include a phone number. `.gitignore` leaves out the Ola ticket PDF (it shows a vehicle VIN and location) and two old resumes. Without the PDF, the Ola email is sent from Vercel with no attachment; to include it, remove its line from `.gitignore`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server with the API |
| `npm test` / `npm run lint` | Tests (no real email is sent) and code checks |
| `npm run build` then `npm start` | Production build on http://localhost:3000 |
| `npm run build:pages` | Static build with a fresh job list, as used by GitHub Pages |
# Emailautotest
