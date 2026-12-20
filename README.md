# Taking Data with EEG

Record EEG data from a **NeuroSky MindWave Mobile 2** headset.

## Website (recommended)

`web/` is a website that connects to the headset directly from Chrome or Edge, so nothing needs to be installed:

- live attention and meditation, brainwave bands, raw signal and signal quality
- timed recordings with the person's name, handedness, label and notes
- per-account storage: each user signs in and sees only their own recordings
- CSV download in the same format as `mindwave.py`, plus import of old CSV files

See **[DEPLOY.md](DEPLOY.md)** to put it online (GitHub Pages + Supabase, both free) and for user instructions.

```
web/                 the website (static files)
  index.html
  css/style.css
  js/config.js       your Supabase URL + anon key go here
  js/thinkgear.js    headset protocol parser + Web Serial connection
  js/store.js        account / database layer
  js/csv.js          CSV export and import
  js/app.js          user interface
supabase/schema.sql  database table + privacy rules
tools/serve.ps1      local test server
```

## Original Python script

`mindwave.py` still works. It reads from ThinkGear Connector on `localhost:13854` and appends to a CSV file.

```powershell
python -m venv eeg_env
.\eeg_env\Scripts\activate
pip install -r requirements.txt
python mindwave.py
```
