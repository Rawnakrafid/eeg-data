/*
 * Fill these in from your Supabase project:
 *   Supabase dashboard -> Project Settings -> API
 *     SUPABASE_URL      = "Project URL"
 *     SUPABASE_ANON_KEY = the "anon" / "publishable" key  (NOT the service_role / secret key)
 *
 * The anon key is meant to be public. Privacy is enforced by the
 * row-level-security rules in supabase/schema.sql, so each signed-in user
 * can only ever read and change their own recordings.
 *
 * If both are left empty the site runs in "browser-only" mode: no login,
 * and recordings are kept only in the current browser.
 */
window.EEG_CONFIG = {
  SUPABASE_URL: 'https://ewnozhdkwovequpplhmu.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_H4FG2AL3OqnmdMB18Wu7rw_WeEUK7MQ'
};
