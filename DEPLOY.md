# Putting the EEG Recorder online

Two free services are used:

| Service | What it does |
|---|---|
| **GitHub Pages** | Hosts the website (the `web/` folder) at `https://<your-username>.github.io/<repo-name>/` |
| **Supabase** | User accounts (email + password) and the database of recordings. Each account sees only its own recordings, and the database itself enforces that. |

The whole setup takes about 15 minutes.

---

## Part 1: Supabase (accounts and database)

1. Go to <https://supabase.com>, sign up, and click **New project**.
   - Pick a region close to most of your users.
   - Save the database password somewhere safe. The website doesn't need it.
2. When the project is ready, open **SQL Editor → New query**. Paste the whole of
   [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. You should see "Success".
3. Open **Authentication → URL Configuration**:
   - **Site URL:** `https://<your-username>.github.io/<repo-name>/`
   - **Redirect URLs:** add the same address, and also `http://localhost:8000/` for local testing.

   This makes the links in confirmation and password-reset emails bring people back to your site.
4. Open **Project Settings → API** (in newer dashboards: **Project Settings → API Keys** and **Data API**) and copy:
   - the **Project URL**
   - the **anon / publishable** key (never the `service_role` / secret key)
5. Paste both into [`web/js/config.js`](web/js/config.js):

   ```js
   window.EEG_CONFIG = {
     SUPABASE_URL: 'https://abcdefgh.supabase.co',
     SUPABASE_ANON_KEY: 'eyJhbGciOi...'
   };
   ```

   The anon key is designed to be public. It can't read anyone's data without that person's login.

**Emails:** Supabase's built-in email sender is limited to a few emails per hour, which is fine for testing.
Once real users start signing up, set up your own email provider under
**Authentication → Emails → SMTP Settings**. Resend, Brevo and SendGrid all have free tiers.
If you'd rather not use email confirmation at all, you can turn off
**Authentication → Providers → Email → Confirm email**.

---

## Part 2: GitHub Pages (the website)

1. Create a new repository on GitHub. On a free plan it must be **public** for Pages to work.
   The `.gitignore` keeps `Patient CVs/` and every `*.csv` file out of the repository, so no recordings are published.
2. Upload this folder to it. From PowerShell, inside this folder:

   ```powershell
   git init
   git add .
   git commit -m "EEG Recorder website"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```
3. On GitHub, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
4. Open the **Actions** tab. The "Deploy site to GitHub Pages" run takes about a minute.
   After that the site is live at `https://<your-username>.github.io/<repo-name>/`.

Every later `git push` to `main` updates the site automatically.

---

## Alternative: Vercel

`vercel.json` already tells Vercel to publish the `web/` folder with no build step.

1. Sign up at <https://vercel.com> with **Continue with GitHub** (Hobby plan, free).
2. Click **Add New → Project**, find `eeg-data` and click **Import**.
   If it isn't listed, click **Adjust GitHub App Permissions** and give Vercel access to that repository.
3. Leave every setting as it is (Framework Preset: **Other**, Root Directory: `./`) and click **Deploy**.
4. When it finishes you get an address like `https://eeg-data.vercel.app`.
5. In Supabase, **Authentication → URL Configuration**:
   - add that address under **Redirect URLs**;
   - if Vercel becomes your main site, also set it as the **Site URL**.

Every `git push` to `main` redeploys on Vercel too. GitHub Pages and Vercel can run side by side.
If you only want Vercel, turn Pages off in **Settings → Pages** and delete `.github/workflows/deploy-pages.yml`.

---

## Using it (instructions for your users)

1. Use **Google Chrome or Microsoft Edge on a computer** (Windows, Mac, Linux or ChromeOS).
   Phones, Safari and Firefox can't connect to the headset.
2. Pair the **MindWave Mobile 2** in the computer's Bluetooth settings (first time only; if asked, the PIN is `0000`).
3. Close **ThinkGear Connector** if it's running, because it holds on to the headset's connection.
4. Open the site, sign in, click **Connect headset** and pick the MindWave from the list.
   On Windows it may show as a COM port, for example "Standard Serial over Bluetooth link (COM5)".
   If two COM ports appear, try the other one.
5. Wait until signal quality shows **Good**, fill in the details, and click **Start recording**.
   The recording is saved to your account when it finishes. **Download CSV** gives the same
   columns as the old `mindwave.py` script, plus a `poorSignal` column.

Old CSV files from `mindwave.py` can be uploaded with **My recordings → Import CSV**.
They stay private to the account that imports them.

---

## Testing on your own computer

```powershell
powershell -ExecutionPolicy Bypass -File tools\serve.ps1
```

Then open <http://localhost:8000/>. To try the app without a headset, open
<http://localhost:8000/?simulate>. That feeds generated data through the same code path,
and recordings made that way are marked "(simulator)".

If `config.js` is left empty, the site runs in **browser-only mode**: there's no login, and
recordings stay in that one browser. This is useful for trying the site before Supabase is set up.

---

## Notes and limits

- **Blink strength** is estimated in the browser from the raw signal. ThinkGear Connector used its own
  algorithm for this, so the numbers will be similar to the old ones but not identical.
- One row is stored per second, the rate at which the headset sends attention, meditation and band powers.
- The Supabase free tier includes 500 MB of database storage. One 60-second recording is about 10 KB,
  so that's roughly 50,000 recordings.
- Free Supabase projects pause after a week with no activity. Opening the dashboard wakes them up.
- This is a research tool, not a medical device.
