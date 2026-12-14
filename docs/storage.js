import { localApi, supabase } from './config.js?v=desktop';

const storageKey = 'evening-pause:practice-runs:v1';

function readLocalRuns() {
  const stored = localStorage.getItem(storageKey);
  return stored === null ? [] : JSON.parse(stored);
}

function changeLocalRuns(change) {
  const write = () => {
    const runs = readLocalRuns();
    const result = change(runs);
    localStorage.setItem(storageKey, JSON.stringify(runs));
    return result;
  };
  return navigator.locks ? navigator.locks.request(storageKey, write) : write();
}

function localMetrics(runs) {
  return {
    started: runs.length,
    completed: runs.filter(run => run.completed_at !== null).length,
    rated: runs.filter(run => run.helpful !== null).length,
    helpful: runs.filter(run => run.helpful === true).length,
  };
}

const localStore = {
  label: 'Локальная учебная версия · записи в этом браузере',
  metricSource: 'Учебные прогоны в этом браузере',
  async start(id, concern) {
    return changeLocalRuns(runs => {
      const existing = runs.find(run => run.id === id);
      if (existing) return existing;
      const run = { id, concern, started_at: new Date().toISOString(), completed_at: null, helpful: null };
      runs.push(run);
      return run;
    });
  },
  async finish(id, helpful) {
    return changeLocalRuns(runs => {
      const run = runs.find(entry => entry.id === id);
      if (!run) throw new Error('Запись практики отсутствует');
      if (run.completed_at === null) {
        run.completed_at = new Date().toISOString();
        run.helpful = helpful;
      }
      return run;
    });
  },
  async history() {
    return readLocalRuns().sort((a, b) => b.started_at.localeCompare(a.started_at));
  },
  async metrics() {
    return localMetrics(readLocalRuns());
  },
};

function result(response) {
  if (response.error) throw response.error;
  return response.data;
}

function createCloudStore({ url, publishableKey }) {
  let clientRequest;
  let signInRequest;

  function client() {
    clientRequest ??= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.89.0/+esm')
      .then(({ createClient }) => createClient(url, publishableKey))
      .catch(error => {
        clientRequest = undefined;
        throw error;
      });
    return clientRequest;
  }

  async function profileClient() {
    const db = await client();
    const { session } = result(await db.auth.getSession());
    if (!session) {
      signInRequest ??= db.auth.signInAnonymously().then(result).finally(() => {
        signInRequest = undefined;
      });
      await signInRequest;
    }
    return db;
  }

  function profileFromUser(user) {
    const metadata = user?.app_metadata;
    const login = metadata?.demo_nickname;
    return login ? { name: metadata.demo_profile_name ?? login, telegram: metadata.demo_profile_telegram ?? null, login } : null;
  }

  async function authenticatedClient() {
    const db = await client();
    const { session } = result(await db.auth.getSession());
    if (!profileFromUser(session?.user)) throw new Error('profile_required');
    return db;
  }

  return {
    label: 'Учебная версия · Supabase',
    metricSource: 'Все учебные прогоны в Supabase',
    profileStorage: 'Данные профиля и история практик хранятся в Supabase.',
    passwordByteLimit: 72,
    async profile() {
      const db = await client();
      const { session } = result(await db.auth.getSession());
      return profileFromUser(session?.user);
    },
    async openProfile(action, login, password, { name, telegram }) {
      const db = await profileClient();
      const { session } = result(await db.auth.getSession());
      if (!session) throw new Error('session_required');
      const response = await fetch(`${url}/functions/v1/demo-profile`, {
        method: 'POST',
        headers: { apikey: publishableKey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, nickname: login, password, name, telegram }),
      });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error('Profile request failed');
        error.profileCode = data.error;
        throw error;
      }
      const { user } = result(await db.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token }));
      return profileFromUser(user);
    },
    async signOut() {
      const db = await client();
      result(await db.auth.signOut({ scope: 'local' }));
    },
    async recordVisit() {
      const db = await authenticatedClient();
      result(await db.rpc('record_telegram_activity_visit'));
    },
    async start(id, concern) {
      const db = await authenticatedClient();
      return result(await db.rpc('start_practice', { run_id: id, selected_concern: concern }));
    },
    async finish(id, helpful) {
      const db = await authenticatedClient();
      return result(await db.rpc('finish_practice', { run_id: id, was_helpful: helpful }));
    },
    async history() {
      const db = await authenticatedClient();
      return result(await db.from('practice_runs')
        .select('id, concern, started_at, completed_at, helpful')
        .order('started_at', { ascending: false }).limit(100));
    },
    async metrics() {
      const db = await authenticatedClient();
      return result(await db.rpc('practice_demo_metrics'));
    },
  };
}

function createDesktopStore() {
  async function request(path, data) {
    const options = data === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    };
    const response = await fetch(`api/${path}`, options);
    const result = await response.json();
    if (!response.ok) {
      const error = new Error('Local request failed');
      error.profileCode = result.error;
      throw error;
    }
    return result;
  }

  return {
    label: 'Локальная версия · база на этом ПК',
    metricSource: 'Учебные прогоны на этом ПК',
    profileStorage: 'Данные профиля и история практик хранятся на этом ПК.',
    passwordByteLimit: 128,
    profile: () => request('profile'),
    openProfile: (action, login, password, { name, telegram }) => request('profile', { action, login, password, name, telegram }),
    signOut: () => request('logout', {}),
    start: (id, concern) => request('practices/start', { id, concern }),
    finish: (id, helpful) => request('practices/finish', { id, helpful }),
    history: () => request('history'),
    metrics: () => request('metrics'),
  };
}

export const store = localApi ? createDesktopStore()
  : supabase.url && supabase.publishableKey ? createCloudStore(supabase) : localStore;
