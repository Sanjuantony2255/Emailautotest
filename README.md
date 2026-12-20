# RecruitMail Automator

Finds open jobs at the Kerala IT parks (Infopark, Technopark and Cyberpark) that match your keywords, finds the recruiter's email in each posting, and emails them with the right resume attached. React + Vite frontend, Express API.

**Live site:** https://sanjuantony2255.github.io/Emailautotest/

## Features

- **Sender:** every email goes from **sanjuantony01@gmail.com** (`SENDER` in `shared/profiles.js`). Automatic sending refuses any other Google account.
- **Two buttons.** **Automate send** sends the emails itself, resume attached. **Send manually** opens the email in Gmail for you to check, attach the resume and send.
- **Many recipients at once** (all pages except Ola). Type, or paste a whole list of, email addresses into **To**: each becomes a chip you can remove. Duplicates and invalid addresses are caught. Automate send emails every address separately, so recruiters never see each other, and shows sent / failed on each chip. If some fail, the button changes to **Automate send to N remaining**. The Ola page keeps a plain To box and sends one email to its addresses together.
- **Subject from the job.** Automate send gives each application a subject made from its posting, e.g. "Application for Software Testing Trainee at Softnotions Technologies – Sanju Antony, MCA": batch, experience and location notes are dropped from the title, and "(P) Ltd"-style endings from the company. Recruiters added to the To list from the job list keep their job's subject; other addresses use the template subject.
- **Job search across three parks.** [Infopark](https://infopark.in/companies-job) (Kochi, Cherthala, Thrissur), [Technopark](https://technopark.in/job-search) (Thiruvananthapuram) and [Cyberpark](https://cyberparks.in/careers/) (Kozhikode).
- **Recruiter email detection.** Each posting is read for addresses in its contact field, mailto links and text, including hidden forms such as `hr [at] company [dot] com` and Cloudflare-protected addresses. Park office addresses, `noreply`, placeholders and look-alikes such as `logo@2x.png` are ignored. When a posting has several addresses, HR and careers addresses come first, then named people, then `info@`-style ones; you can pick another from a drop-down.
- **Editable keywords** per profile, remembered in your browser. Titles match as whole words, and spelling variants such as "Full-Stack", "Front End", "React.js", ".NET"/"Dot Net" and "Jr." count as the same keyword. Senior, lead, principal, architect, manager, head and director roles are left out.
- **Leave out titles with** (per profile, editable): words that rule a title out, such as "sales" or "civil", so "Quality Analyst - Steel Detailing" is not listed as a QA job.
- **Search job descriptions too** (optional): also finds jobs with a general title, such as "Trainee" or "Software Engineer", whose description names at least two different keywords ("test" and "testing" count as one). They are marked "Keywords in description", listed after title matches and never selected for you.
- **Experience.** Each posting is read for the experience it asks for: from the title ("Java Developer (5+ years)"), the park's experience field, or the description ("Experience: 1–3 Years", "2–3 years of experience"). Filter by **Experience asked** (default: up to 2 years); postings that do not say are always shown. Fresher, trainee and internship roles get a badge and can be shown alone.
- **Filters and sorting:** posted within, park, free text (title, company, place or email); sort by best match (title match, fresher role, recruiter email, recent), newest or closing soon. **Export to CSV** saves the jobs shown.
- **Pre-selection** picks the best job of each recruiter whose title matched, fits the experience filter and was posted in the last six months. Recruiters emailed before (by any job) are marked and not selected again.
- **One email per recruiter per batch.** When several selected jobs share a recruiter address, Automate send emails it once and marks the others skipped.
- Walk-in interviews (Technopark), job locations, and Cyberpark "apply on our site" links are shown.
- **Add to recipients** puts the recruiters of the selected jobs into the To list, to send them all one email together.
- Jobs and recruiters you have already applied to are remembered in your browser and can be hidden.

Keywords, templates and resume names are in `shared/profiles.js`. Resumes are in `public/`.

## Run locally

Needs [Node.js](https://nodejs.org/) 20.19 or newer.

```bash
npm install
cp .env.example .env   # then fill in GMAIL_ADDRESS and GMAIL_APP_PASSWORD
npm run dev
```

Open http://localhost:5173. The API runs inside the dev server, so there is nothing else to start. Job search works without the Gmail settings; only sending needs them.

`GMAIL_APP_PASSWORD` is a [Gmail App Password](https://myaccount.google.com/apppasswords), not your login password. `.env` is ignored by Git; never commit it. Use the App Password of sanjuantony01@gmail.com; the page warns if the server sends from another address.

## Deploy from GitHub

| | GitHub Pages | Vercel |
|---|---|---|
| Job search | Every open job, refreshed every morning; filtered by your keywords in the browser (descriptions included) | Live |
| Automate send | Needs a Google client ID (below); then one click, resume attached | One click, resume attached |
| Send manually | Always works | Always works |
| Settings | None, or one variable (`GOOGLE_CLIENT_ID`) | Three environment variables |

### GitHub Pages

1. Push this project to the `main` branch of a GitHub repository.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In **Actions**, run **Deploy to GitHub Pages**. It also runs on every push and daily at about 8 AM India time, which refreshes the job list.

GitHub pauses scheduled runs after 60 days without activity in a public repository; re-enable them from the Actions tab.

#### Send from GitHub Pages (optional)

GitHub Pages has no server, so **Automate send** needs a Google OAuth client ID; until it has one, only **Send manually** works. With it, the site asks you to sign in as sanjuantony01@gmail.com the first time you press Automate send; the permission lasts about an hour and is kept only in the open tab.

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project.
2. **APIs & Services > Library**: enable the **Gmail API**.
3. **APIs & Services > OAuth consent screen**: choose **External**, fill in the app name and your email, and under **Test users** add `sanjuantony01@gmail.com`. Leave it in **Testing**; you are its only user.
4. **APIs & Services > Credentials > Create credentials > OAuth client ID**: type **Web application**, and under **Authorized JavaScript origins** add `https://sanjuantony2255.github.io` (your Pages address without the path; add `http://localhost:4173` too to try it locally).
5. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`; it is not a secret).
6. In the GitHub repository: **Settings > Secrets and variables > Actions > Variables > New repository variable**, name `GOOGLE_CLIENT_ID`, value the client ID.
7. Re-run **Deploy to GitHub Pages** in the Actions tab.

Google shows a "Google hasn't verified this app" warning while the app is in Testing; choose **Continue**. Only the test users you listed can sign in.

### Vercel

1. Import the GitHub repository in Vercel.
2. Add `GMAIL_ADDRESS`, `GMAIL_APP_PASSWORD` and `APP_ACCESS_KEY` under **Settings > Environment Variables**.
3. Deploy. If you add or change a setting later, redeploy for it to take effect.
4. Open the site, type the access key, and press **Check Gmail connection**. It signs in without sending anything.

If sending is off, the site names the settings that are missing.

`APP_ACCESS_KEY` is a long random password you choose. Sending stays off until it is set, because otherwise anyone who finds the site could send email from your account.

## Privacy

Everything in `public/` can be downloaded by anyone who opens the site, and the templates include a phone number. `.gitignore` leaves out the Ola ticket PDF (it shows a vehicle VIN and location) and two old resumes. Without the PDF, the Ola email is sent with no attachment; to include it, remove its line from `.gitignore`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server with the API |
| `npm test` / `npm run lint` | Tests (no real email is sent) and code checks |
| `npm run build` then `npm start` | Production build on http://localhost:3000 |
| `npm run fetch-jobs` | Save every open job to `public/data/jobs.json` |
| `npm run build:pages` | Static build with a fresh job list, as used by GitHub Pages |
