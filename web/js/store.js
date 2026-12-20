/*
 * Where recordings are kept.
 *   SupabaseStore - per-account storage in the cloud (used when config.js is filled in)
 *   LocalStore    - this browser only (used when config.js is empty)
 * Both expose the same methods so the app does not care which one it uses.
 */
(function (global) {
  'use strict';

  const LIST_COLUMNS = 'id,created_at,subject_name,handedness,label,notes,duration_seconds,sample_count,avg_attention,avg_meditation,source';

  class SupabaseStore {
    constructor(url, key) {
      this.client = global.supabase.createClient(url, key);
      this.kind = 'cloud';
    }

    /* ---- auth ---- */
    async getUser() {
      const { data } = await this.client.auth.getSession();
      return data.session ? data.session.user : null;
    }
    onAuthChange(cb) {
      this.client.auth.onAuthStateChange((event, session) => cb(event, session ? session.user : null));
    }
    async signIn(email, password) {
      const { error } = await this.client.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
    async signUp(email, password) {
      const { data, error } = await this.client.auth.signUp({
        email, password, options: { emailRedirectTo: siteUrl() }
      });
      if (error) throw error;
      return { needsConfirmation: !data.session };
    }
    async resetPassword(email) {
      const { error } = await this.client.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
      if (error) throw error;
    }
    async updatePassword(password) {
      const { error } = await this.client.auth.updateUser({ password });
      if (error) throw error;
    }
    async signOut() {
      await this.client.auth.signOut();
    }

    /* ---- recordings ---- */
    async list() {
      const { data, error } = await this.client.from('recordings').select(LIST_COLUMNS).order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    }
    async get(id) {
      const { data, error } = await this.client.from('recordings').select('*').eq('id', id).single();
      if (error) throw error;
      return data;
    }
    /* Full recordings (with samples) for several ids, fetched in batches. */
    async getMany(ids, onProgress) {
      const out = [];
      for (let i = 0; i < ids.length; i += 25) {
        const chunk = ids.slice(i, i + 25);
        const { data, error } = await this.client.from('recordings').select('*').in('id', chunk);
        if (error) throw error;
        out.push(...data);
        if (onProgress) onProgress(out.length, ids.length);
      }
      const order = new Map(ids.map((id, k) => [id, k]));
      return out.sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    async insert(rec) {
      const { data, error } = await this.client.from('recordings').insert(rec).select(LIST_COLUMNS).single();
      if (error) throw error;
      return data;
    }
    async remove(id) {
      const { error } = await this.client.from('recordings').delete().eq('id', id);
      if (error) throw error;
    }
  }

  class LocalStore {
    constructor() {
      this.kind = 'local';
      this.key = 'eeg_recordings_v1';
    }
    _all() {
      try { return JSON.parse(localStorage.getItem(this.key)) || []; } catch (_) { return []; }
    }
    _save(all) {
      try {
        localStorage.setItem(this.key, JSON.stringify(all));
      } catch (e) {
        throw new Error('This browser has run out of space for recordings. Download and delete some, or set up the cloud database.');
      }
    }
    async getUser() { return { email: 'browser-only mode', local: true }; }
    onAuthChange() { /* no auth */ }
    async signOut() { /* no auth */ }
    async list() {
      return this._all().map(r => { const c = Object.assign({}, r); delete c.samples; return c; })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    async get(id) {
      const r = this._all().find(x => x.id === id);
      if (!r) throw new Error('Recording not found');
      return r;
    }
    async getMany(ids) {
      const all = this._all();
      return ids.map(id => all.find(x => x.id === id)).filter(Boolean);
    }
    async insert(rec) {
      const all = this._all();
      const row = Object.assign({ id: uuid(), created_at: new Date().toISOString() }, rec);
      all.push(row);
      this._save(all);
      const c = Object.assign({}, row); delete c.samples; return c;
    }
    async remove(id) {
      this._save(this._all().filter(x => x.id !== id));
    }
  }

  function siteUrl() {
    return global.location.origin + global.location.pathname;
  }
  function uuid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  function createStore() {
    const cfg = global.EEG_CONFIG || {};
    if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) {
      if (!global.supabase) throw new Error('Could not load the Supabase library. Check your internet connection.');
      return new SupabaseStore(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    }
    return new LocalStore();
  }

  global.EEGStore = { createStore };
})(window);
