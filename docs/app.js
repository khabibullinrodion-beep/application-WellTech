import { store } from './storage.js?v=telegram-activity';
import { breathingSteps, dayOpening, eveningSteps } from './practices.js';
import { mountSquareBreathing, squareMarkup } from './square-breathing.js';

const view = document.querySelector('#view');
const nav = document.querySelectorAll('nav a');
const music = {
  element: document.querySelector('#practice-music'), button: '#music-toggle',
  playLabel: 'Включить музыку', pauseLabel: 'Поставить музыку на паузу',
  errorMessage: 'Музыка не загрузилась. Можно повторить попытку.',
};
const narration = {
  element: document.querySelector('#practice-voice'), button: '#voice-toggle',
  playLabel: 'Прослушать шаг', pauseLabel: 'Поставить озвучку на паузу',
  errorMessage: 'Озвучка не загрузилась. Можно повторить попытку или прочитать шаг.',
};
const concerns = {
  thoughts: 'Мысли крутятся по кругу',
  day: 'Трудно переключиться после дня',
  breathing: 'Спокойное дыхание',
};
const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const percentFormat = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 0 });

let page;
let revision = 0;
let phase = 'choose';
let step = 0;
let run;
let startAttempt;
let saving = false;
let practiceNotice = '';
let disposeSquare;
const welcomeSong = document.querySelector('#welcome-song');
let welcomeAttempted = false;
let welcomeDisabled = false;

function stopWelcomeSong() {
  welcomeSong.pause();
  if (welcomeSong.currentTime > 0) welcomeSong.currentTime = 0;
}

function startWelcomeSong() {
  if (!welcomeDisabled && welcomeSong.paused) void welcomeSong.play().catch(() => {});
}

function disableWelcomeSong() {
  welcomeDisabled = true;
  stopWelcomeSong();
  const controls = view.querySelector('#welcome-song-controls');
  if (controls) controls.hidden = true;
}

document.querySelector('#storage-label').textContent = store.label;

function show(html, focus = true, busy = false) {
  view.innerHTML = html;
  view.setAttribute('aria-busy', String(busy));
  if (focus) view.querySelector('h1')?.focus();
}

function heading(title, className = 'flow-title') {
  return `<h1 class="${className}" tabindex="-1">${title}</h1>`;
}

function error(message, form) {
  const alert = form.querySelector('[role="alert"]');
  alert.textContent = message;
  alert.hidden = false;
}

function choice(name, value, label) {
  return `<label class="choice"><input type="radio" name="${name}" value="${value}"><span>${label}</span></label>`;
}

function updateAudioButton(player) {
  const button = view.querySelector(player.button);
  if (button) button.textContent = player.element.paused || player.element.ended ? player.playLabel : player.pauseLabel;
}

async function toggleAudio(player, otherPlayer) {
  const { element } = player;
  view.querySelector('#audio-status').textContent = '';
  if (!element.paused && !element.ended) {
    element.pause();
    return;
  }
  otherPlayer.element.pause();
  const source = element.getAttribute('src');
  if (element.error) element.load();
  try {
    await element.play();
  } catch (error) {
    const status = view.querySelector('#audio-status');
    if (status && error.name !== 'AbortError' && element.getAttribute('src') === source) {
      status.textContent = player.errorMessage;
    }
  }
  updateAudioButton(player);
}

function stopPracticeAudio() {
  for (const { element } of [music, narration]) {
    element.pause();
    if (element.currentTime > 0) element.currentTime = 0;
  }
}

async function save(form, submit, failure, submitButton = form.querySelector('button[type="submit"]')) {
  if (saving) return;
  saving = true;
  const controls = [...form.elements];
  const originalText = submitButton.textContent;
  controls.filter(control => control !== submitButton).forEach(control => { control.disabled = true; });
  submitButton.setAttribute('aria-disabled', 'true');
  submitButton.textContent = 'Сохраняем…';
  form.querySelector('[role="alert"]').hidden = true;
  let saved = false;
  try {
    await submit();
    saved = true;
  } catch (cause) {
    const currentForm = view.querySelector('form');
    if (currentForm?.id === form.id) error(typeof failure === 'function' ? failure(cause) : failure, currentForm);
  } finally {
    saving = false;
    controls.filter(control => control !== submitButton).forEach(control => { control.disabled = false; });
    submitButton.removeAttribute('aria-disabled');
    submitButton.textContent = originalText;
    if (saved && page === 'practice') renderPractice();
  }
}

function renderChoose(focus) {
  show(`<div class="start-layout">
    <section class="intro">
      <div class="orb" aria-hidden="true"></div>
      ${heading('Вдох-выдох', '')}
      <p>Короткие практики перед сном для тех вечеров, когда трудно переключиться.</p>
    </section>
    <section class="panel start-panel" aria-labelledby="choose-title">
      <p class="eyebrow">2–3 минуты · в своём темпе</p>
      <h2 id="choose-title">Что тебе сейчас нужно?</h2>
      <form id="start-form">
        <fieldset><legend>Выбери один вариант</legend><div class="choices">
          ${Object.entries(concerns).map(([value, label]) => choice('concern', value, label)).join('')}
          ${choice('concern', 'square', 'Дыхание по квадрату')}
        </div></fieldset>
        <button type="submit" class="button primary">Начать практику</button>
        <p class="error" role="alert" hidden></p>
      </form>
      <div class="actions" id="welcome-song-controls" ${welcomeDisabled ? 'hidden' : ''}><button type="button" class="button secondary" id="welcome-song-toggle">Выключить песню</button></div>
    </section>
  </div>`, focus);
  const form = view.querySelector('form');
  if (!welcomeAttempted) {
    welcomeAttempted = true;
    welcomeSong.volume = .65;
    startWelcomeSong();
  }
  view.querySelector('#welcome-song-toggle').addEventListener('click', disableWelcomeSong);
  form.addEventListener('change', disableWelcomeSong);
  if (startAttempt) form.elements.concern.value = startAttempt.concern;
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    const concern = new FormData(form).get('concern');
    if (concern === 'square') {
      startAttempt = undefined;
      location.hash = '#square';
      return;
    }
    if (!Object.hasOwn(concerns, concern)) {
      error('Выбери вариант, чтобы начать практику.', form);
      form.querySelector('input').focus();
      return;
    }
    if (startAttempt?.concern !== concern) startAttempt = { id: crypto.randomUUID(), concern };
    save(form, async () => {
      run = await store.start(startAttempt.id, concern);
      startAttempt = undefined;
      step = 0;
      phase = run.completed_at ? 'saved' : 'step';
    }, 'Не удалось начать практику. Попробуй ещё раз.');
  });
}

function renderStep(focus) {
  const steps = run.concern === 'breathing' ? breathingSteps : eveningSteps;
  const [title, text, clip] = step === 0 && run.concern === 'day' ? dayOpening : steps[step];
  const voiceSource = `audio/voice/${clip}.mp3`;
  if (narration.element.getAttribute('src') !== voiceSource) {
    narration.element.pause();
    narration.element.src = voiceSource;
  }
  const progress = steps.map((_, index) => `<span class="${index <= step ? 'done' : ''}"></span>`).join('');
  show(`<section class="panel narrow">
    <p class="eyebrow">Шаг ${step + 1} из ${steps.length}</p>
    ${heading(title)}
    <div class="steps" aria-hidden="true">${progress}</div>
    ${run.concern === 'breathing' ? '<div class="breathing-visual" aria-hidden="true"><div class="orb"></div></div>' : ''}
    <p class="instruction">${text}</p>
    <div class="audio-controls">
      <button type="button" id="voice-toggle" class="button secondary">${narration.playLabel}</button>
      <button type="button" id="music-toggle" class="button secondary">${music.playLabel}</button>
      <span id="audio-status" role="status" class="muted"></span>
    </div>
    <div class="actions">
      <button type="button" id="next-step" class="button primary">${step + 1 === steps.length ? 'Перейти к оценке' : 'Дальше'}</button>
      ${step > 0 ? '<button type="button" id="previous-step" class="button secondary">Назад</button>' : ''}
    </div>
  </section>`, focus);
  updateAudioButton(music);
  updateAudioButton(narration);
  view.querySelector('#music-toggle').addEventListener('click', () => toggleAudio(music, narration));
  view.querySelector('#voice-toggle').addEventListener('click', () => toggleAudio(narration, music));
  view.querySelector('#next-step').addEventListener('click', () => {
    if (step + 1 === steps.length) phase = 'rating';
    else step++;
    renderPractice();
  });
  view.querySelector('#previous-step')?.addEventListener('click', () => {
    step--;
    renderPractice();
  });
}

function renderRating(focus) {
  show(`<section class="panel narrow">
    ${heading('Как прошла пауза?')}
    <form id="finish-form">
      <fieldset><legend>Практика была полезна?</legend><div class="choices">
        ${choice('helpful', 'yes', 'Да')}${choice('helpful', 'no', 'Нет')}${choice('helpful', 'skip', 'Пропустить оценку')}
      </div></fieldset>
      <button type="submit" class="button primary">Сохранить результат</button>
      <p class="error" role="alert" hidden></p>
    </form>
  </section>`, focus);
  const form = view.querySelector('form');
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    const answer = new FormData(form).get('helpful');
    if (!['yes', 'no', 'skip'].includes(answer)) {
      error('Выбери ответ или пропусти оценку.', form);
      form.querySelector('input').focus();
      return;
    }
    save(form, async () => {
      run = await store.finish(run.id, answer === 'skip' ? null : answer === 'yes');
      phase = 'saved';
    }, 'Не удалось сохранить результат. Выбранный ответ остался на экране. Попробуй ещё раз.');
  });
}

function renderPractice(focus = true) {
  if (phase !== 'step') stopPracticeAudio();
  switch (phase) {
    case 'step': return renderStep(focus);
    case 'rating': return renderRating(focus);
    case 'saved': {
      const rating = run.helpful === null ? 'Оценка пропущена' : run.helpful ? 'Была полезна' : 'Не была полезна';
      show(`<section class="panel narrow">
        ${heading('Результат сохранён')}
        <p><strong>${concerns[run.concern] ?? 'Вдох-выдох'}</strong> · ${rating}</p>
        <p class="muted">Запись доступна в истории практик.</p>
        <div class="actions">
          <a href="#history" class="button primary">Открыть историю</a>
          <button type="button" id="start-over" class="button secondary">Новая практика</button>
        </div>
      </section>`, focus);
      view.querySelector('#start-over').addEventListener('click', () => {
        phase = 'choose';
        renderPractice();
      });
      break;
    }
    default: renderChoose(focus);
  }
}

const profileErrors = {
  invalid_input: 'Проверь логин и пароль. Для пароля нужны хотя бы 6 символов.',
  invalid_credentials: 'Логин или пароль не подошёл. Проверь данные и попробуй снова.',
  nickname_taken: 'Этот логин уже занят. Выбери другой или войди.',
  profile_exists: 'Профиль уже создан. Обнови страницу или войди со своим логином.',
  profile_created_login_needed: 'Профиль создан. Выбери «Войти в свой профиль» и введи свой логин и пароль.',
  invalid_name: 'Укажи имя длиной до 80 символов.',
  invalid_telegram: 'Укажи имя пользователя в Telegram, например @primer.',
  rate_limit: 'Слишком много попыток. Подожди немного и попробуй снова.',
};

function resetPractice() {
  phase = 'choose';
  step = 0;
  run = undefined;
  startAttempt = undefined;
}

function renderProfile(profile, message = '', registering = true, savedLogin = '') {
  if (profile) {
    show(`<section class="panel narrow">
      ${heading('Профиль')}
      <p id="profile-notice" role="status" ${message ? '' : 'hidden'}></p>
      <p>Имя: <strong id="profile-name"></strong></p>
      <p>Логин: <span id="profile-login"></span></p>
      ${profile.telegram ? '<p>Telegram: <span id="profile-telegram"></span></p>' : ''}
      <div class="actions"><a href="#history" class="button primary">Открыть свою историю</a></div>
      <form id="signout-form">
        <div class="actions"><button type="submit" class="button secondary">Выйти из профиля</button></div>
        <p class="error" role="alert" hidden></p>
      </form>
    </section>`);
    view.querySelector('#profile-name').textContent = profile.name;
    view.querySelector('#profile-login').textContent = profile.login;
    if (profile.telegram) view.querySelector('#profile-telegram').textContent = `@${profile.telegram}`;
    view.querySelector('#profile-notice').textContent = message;
    const form = view.querySelector('#signout-form');
    form.addEventListener('submit', event => {
      event.preventDefault();
      save(form, async () => {
        await store.signOut();
        resetPractice();
        if (page === 'profile') await navigate(true, 'Ты вышел из профиля.');
      }, 'Не удалось выйти из профиля. Попробуй ещё раз.');
    });
    return;
  }

  show(`<div class="start-layout auth-layout">
    <div class="intro auth-intro">
      <div class="orb" aria-hidden="true"></div>
      <p>Короткие практики перед сном</p>
    </div>
    <section class="panel auth-panel">
    ${heading(registering ? 'Создай профиль' : 'Войди в профиль', 'flow-title')}
    <p id="profile-notice" role="status" ${message ? '' : 'hidden'}></p>
    <p class="muted">${store.profileStorage}</p>
    <form id="profile-form" novalidate>
      <div class="profile-fields">
        ${registering ? `
          <label for="profile-display-name">Имя</label>
          <input id="profile-display-name" name="name" autocomplete="given-name" maxlength="80" required>
          <label for="profile-telegram">Твой Telegram</label>
          <input id="profile-telegram" name="telegram" placeholder="@username" autocomplete="off" autocapitalize="none" maxlength="33" required>
        ` : ''}
        <label for="profile-nickname">${registering ? 'Придумай логин' : 'Логин'}</label>
        <input id="profile-nickname" name="nickname" autocomplete="username" maxlength="24" aria-describedby="nickname-hint" required>
        <small id="nickname-hint" class="muted">От 3 до 24 символов. Буквы, цифры, дефис или подчёркивание.</small>
        <label for="profile-password">${registering ? 'Придумай пароль' : 'Пароль'}</label>
        <input id="profile-password" name="password" type="password" autocomplete="${registering ? 'new-password' : 'current-password'}" minlength="6" maxlength="${store.passwordByteLimit}" aria-describedby="password-hint" required>
        <small id="password-hint" class="muted">От 6 символов.</small>
      </div>
      <div class="actions">
        <button type="submit" class="button primary">${registering ? 'Создать профиль' : 'Войти'}</button>
        <button type="button" id="profile-mode" class="button secondary">${registering ? 'Войти в свой профиль' : 'Зарегистрироваться'}</button>
      </div>
      <p class="error" role="alert" hidden></p>
    </form>
  </section></div>`);
  view.querySelector('#profile-notice').textContent = message;
  const form = view.querySelector('form');
  form.elements.nickname.value = savedLogin;
  view.querySelector('#profile-mode').addEventListener('click', () => {
    if (!saving) renderProfile(null, '', !registering, form.elements.nickname.value);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(form);
    const nickname = fields.get('nickname').normalize('NFKC').trim();
    const password = fields.get('password');
    if (!/^[\p{Script=Latin}\p{Script=Cyrillic}0-9_-]{3,24}$/u.test(nickname)) {
      error('Введи логин от 3 до 24 символов. Подойдут буквы, цифры, дефис и подчёркивание.', form);
      form.elements.nickname.focus();
      return;
    }
    const passwordLength = Array.from(password).length;
    if (passwordLength < 6 || new TextEncoder().encode(password).length > store.passwordByteLimit) {
      error(passwordLength < 6 ? 'Введи пароль от 6 символов.' : 'Пароль слишком длинный. Попробуй сделать его короче.', form);
      form.elements.password.focus();
      return;
    }
    const submit = event.submitter ?? form.querySelector('button[type="submit"]');
    const action = registering ? 'register' : 'login';
    save(form, async () => {
      // Request playback during the submit gesture and unmute after authentication succeeds.
      if (!welcomeDisabled) {
        welcomeSong.muted = true;
        welcomeSong.volume = 0;
        startWelcomeSong();
      }
      try {
        await store.openProfile(action, nickname, password, { name: fields.get('name'), telegram: fields.get('telegram') });
      } catch (cause) {
        stopWelcomeSong();
        throw cause;
      }
      welcomeAttempted = true;
      if (welcomeSong.currentTime > 0) welcomeSong.currentTime = 0;
      welcomeSong.volume = .65;
      welcomeSong.muted = false;
      startWelcomeSong();
      resetPractice();
      practiceNotice = action === 'register' ? 'Профиль создан.' : 'Вход выполнен.';
      location.hash = '#practice';
    }, cause => profileErrors[cause.profileCode] ?? 'Не удалось открыть профиль. Попробуй ещё раз.', submit);
  });
}

function historyContent(runs) {
  if (!runs.length) return '<p class="muted">Здесь появятся записи после первой практики.</p><div class="actions"><a class="button primary" href="#practice">Выбрать практику</a></div>';
  return `<ul class="history-list">${runs.map(entry => {
    const started = new Date(entry.started_at);
    const status = entry.completed_at ? 'Завершена' : 'Начата';
    const rating = entry.helpful === null ? '' : ` · ${entry.helpful ? 'Была полезна' : 'Не была полезна'}`;
    return `<li><div><strong>${concerns[entry.concern] ?? 'Вдох-выдох'}</strong>
      <time datetime="${started.toISOString()}">${dateFormat.format(started)}</time></div>
      <span class="data-tag">${status}${rating} · учебная запись</span></li>`;
  }).join('')}</ul>`;
}

function ratio(numerator, denominator) {
  return denominator ? percentFormat.format(numerator / denominator) : '—';
}

function metricsContent(counts) {
  const started = Number(counts.started);
  const completed = Number(counts.completed);
  const rated = Number(counts.rated);
  const helpful = Number(counts.helpful);
  return `<p class="muted">${store.metricSource}. Показатели описывают прохождение сценария.</p>
    <section class="metric-grid" aria-label="Показатели сценария">
      <article class="panel"><h2>Начатые практики</h2><p class="metric-value">${started}</p><p class="muted">Число событий <code>practice_started</code>.</p></article>
      <article class="panel"><h2>Доля завершённых</h2><p class="metric-value">${ratio(completed, started)}</p><p class="muted">Завершено ${completed} из ${started}.</p></article>
      <article class="panel"><h2>Доля ответов «Да»</h2><p class="metric-value">${ratio(helpful, rated)}</p><p class="muted">«Да» — ${helpful} из ${rated} оценок.</p></article>
    </section>
    <section class="panel" aria-labelledby="events-title"><h2 id="events-title">Исходные события</h2>
      <div class="table-wrap" tabindex="0" aria-label="Таблица событий"><table>
        <thead><tr><th scope="col">Событие</th><th scope="col">Когда записывается</th><th scope="col">Кол-во</th></tr></thead>
        <tbody>
          <tr><td><code>practice_started</code></td><td>Практика начата</td><td>${started}</td></tr>
          <tr><td><code>practice_completed</code></td><td>Результат сохранён</td><td>${completed}</td></tr>
          <tr><td><code>helpfulness_recorded</code></td><td>Сохранена оценка «Да» или «Нет»</td><td>${rated}</td></tr>
        </tbody>
      </table></div>
    </section>`;
}

async function navigate(focus = true, message = '') {
  const route = location.hash.slice(1);
  const request = ++revision;
  disposeSquare?.();
  disposeSquare = undefined;
  const protectedLinks = [...nav].filter(link => link.dataset.page !== 'profile');
  let profile;
  try {
    profile = await store.profile?.();
  } catch {
    if (request !== revision) return;
    protectedLinks.forEach(link => { link.hidden = true; });
    stopPracticeAudio();
    show(`<section class="panel narrow">${heading('Профиль')}<p role="alert" class="error">Не удалось загрузить профиль.</p>
      <div class="actions"><button type="button" class="button secondary">Повторить</button></div></section>`, focus);
    view.querySelector('button').addEventListener('click', () => navigate());
    return;
  }
  if (request !== revision) return;
  if (profile && !document.hidden) void store.recordVisit?.().catch(() => {});
  page = !profile || route === 'profile' ? 'profile' : ['history', 'metrics', 'square'].includes(route) ? route : 'practice';
  if (page !== 'practice') {
    stopWelcomeSong();
  }
  if (!profile && route !== 'profile') history.replaceState(null, '', '#profile');
  protectedLinks.forEach(link => { link.hidden = !profile; });
  document.querySelector('.brand').href = profile ? '#practice' : '#profile';
  nav.forEach(link => {
    if (link.dataset.page === (page === 'square' ? 'practice' : page)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (page === 'practice') {
    renderPractice(focus);
    if (practiceNotice) {
      const notice = document.createElement('p');
      notice.id = 'profile-notice';
      notice.setAttribute('role', 'status');
      notice.textContent = practiceNotice;
      view.prepend(notice);
      practiceNotice = '';
    }
    return;
  }
  stopPracticeAudio();
  if (page === 'square') {
    show(squareMarkup, focus);
    disposeSquare = mountSquareBreathing(view, () => {
      resetPractice();
      practiceNotice = 'Упражнение завершено.';
      location.hash = '#practice';
    });
    return;
  }
  if (page === 'profile') {
    if (!store.profile) return show(`<section class="panel narrow">${heading('Профиль')}<p>Для входа запусти версию приложения с подключённой базой данных.</p></section>`, focus);
    return renderProfile(profile, message);
  }
  const isHistory = page === 'history';
  const title = isHistory ? 'История практик' : 'Метрики сценария';
  const header = `<div class="subheading">${heading(title)}</div>`;
  show(`${header}<p role="status" class="muted">Загружаем записи…</p>`, focus, true);
  try {
    const data = await (isHistory ? store.history() : store.metrics());
    if (request !== revision) return;
    const content = isHistory ? `<section class="panel">${historyContent(data)}</section>` : metricsContent(data);
    show(`${header}${content}`, document.activeElement === view.querySelector('h1'));
  } catch {
    if (request !== revision) return;
    show(`${header}<p role="alert" class="error">Не удалось загрузить записи.</p>
      <div class="actions"><button type="button" class="button secondary">Повторить</button></div>`, false);
    view.querySelector('button').addEventListener('click', () => navigate());
  }
}

for (const player of [music, narration]) {
  for (const event of ['play', 'pause', 'ended']) player.element.addEventListener(event, () => updateAudioButton(player));
}
window.addEventListener('pagehide', stopPracticeAudio);
window.addEventListener('pagehide', stopWelcomeSong);
for (const event of ['click', 'keydown']) {
  view.addEventListener(event, ({ target }) => {
    if (page === 'practice' && phase === 'choose' && !target.closest('#start-form, a, button')) {
      startWelcomeSong();
    }
  });
}
window.addEventListener('hashchange', () => navigate());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void store.recordVisit?.().catch(() => {});
});
navigate(false);
