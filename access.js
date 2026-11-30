'use strict';
const project = 'https://rpuoctpihutzcpaxbowi.supabase.co';
const publicKey = 'sb_publishable_65ykdA0EvoLpvyQ-WwtlZA_VeYV-KRj';
const sessionKey = 'fitcoach.auth.v1';
const pick = selector => document.querySelector(selector);
const form = pick('#form'), panel = pick('#panel'), frame = pick('iframe');
const message = pick('#message'), bar = pick('header');
let session, checking = false, expiryTimer, generation = 0;
try { session = JSON.parse(sessionStorage.getItem(sessionKey)); } catch {}

function persist(value) {
  session = value;
  if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
  else sessionStorage.removeItem(sessionKey);
}
async function api(path, body, token) {
  const headers = { apikey: publicKey };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(project + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.msg || data.message || data.error_description || 'Ошибка сервера ' + response.status);
    error.status = response.status;
    throw error;
  }
  return response;
}
function showPanel(text) {
  clearTimeout(expiryTimer);
  frame.removeAttribute('srcdoc');
  frame.hidden = bar.hidden = true;
  panel.hidden = false;
  form.hidden = !!session;
  pick('#intro').hidden = !!session;
  pick('#out').hidden = pick('#again').hidden = !session;
  message.textContent = text;
}
function logout() {
  generation++;
  const token = session?.access_token;
  persist(null);
  showPanel('');
  if (token) api('/auth/v1/logout?scope=local', {}, token).catch(() => {});
}
function deviceStorage(id) {
  const prefix = 'fc.account.' + id + '.';
  // Import only on an explicit choice by the signed-in owner of the device.
  if (!localStorage.getItem('fc.legacy.claimed') && localStorage.getItem('fitcoach_data_v1')
    && !localStorage.getItem(prefix + 'legacyDecision')) {
    if (confirm('На устройстве есть записи прежней версии. Это ваши данные? Перенести их копию в этот аккаунт?')) {
      for (const key of Object.keys(localStorage).filter(k => k.startsWith('fitcoach_'))) {
        if (localStorage.getItem(prefix + key) === null) localStorage.setItem(prefix + key, localStorage.getItem(key));
      }
      localStorage.setItem('fc.legacy.claimed', id);
    }
    localStorage.setItem(prefix + 'legacyDecision', '1');
  }
  return {
    getItem: key => localStorage.getItem(prefix + key),
    setItem: (key, value) => localStorage.setItem(prefix + key, value),
    removeItem: key => localStorage.removeItem(prefix + key)
  };
}
async function check() {
  if (!session || checking) return;
  checking = true;
  const attempt = generation;
  try {
    if (!session.expires_at || session.expires_at * 1000 < Date.now() + 60000) {
      const response = await api('/auth/v1/token?grant_type=refresh_token', {refresh_token: session.refresh_token});
      const next = await response.json();
      if (attempt !== generation) return;
      persist(next);
    }
    const token = session.access_token;
    const response = await api('/rest/v1/rpc/fitcoach_my_access', {}, token);
    const [access] = await response.json();
    if (attempt !== generation) return;
    if (!access) throw new Error('Сервер не вернул сведения о доступе.');
    if (!access.has_access) {
      showPanel('Доступ закончился. Для продления свяжись с владельцем FitCoach и укажи почту своего аккаунта. После подтверждения оплаты нажми «Проверить доступ».');
      return;
    }
    const end = Math.max(Date.parse(access.trial_until), Date.parse(access.paid_until) || 0);
    if (frame.hidden) {
      const user = await (await api('/auth/v1/user', undefined, token)).json();
      const html = await (await api('/storage/v1/object/authenticated/fitcoach-cabinet/cabinet.txt', undefined, token)).text();
      if (attempt !== generation) return;
      window.fitcoachDeviceStorage = deviceStorage(user.id);
      frame.srcdoc = html;
    }
    panel.hidden = true;
    bar.hidden = frame.hidden = false;
    pick('#until').textContent = 'Доступ до ' + new Date(end).toLocaleString('ru-RU');
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(check, Math.min(60000, Math.max(1000, end - Date.now())));
  } catch (error) {
    if (attempt !== generation) return;
    if ([400,401].includes(error.status) && /token|refresh|jwt|session/i.test(error.message)) {
      persist(null);
      showPanel('Сессия завершилась. Войди снова.');
    } else showPanel('Не удалось проверить доступ. Проверь интернет и повтори попытку. ' + error.message);
  } finally { checking = false; }
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const signup = event.submitter?.value === 'signup';
  const credentials = {email: form.elements.email.value.trim(), password: form.elements.password.value};
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(b => b.disabled = true);
  try {
    const path = signup ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
    const data = await (await api(path, credentials)).json();
    if (!data.access_token) { message.textContent = 'Проверь почту. После подтверждения вернись сюда и войди.'; return; }
    persist(data); form.elements.password.value = ''; await check();
  } catch (error) { message.textContent = 'Не удалось выполнить вход или регистрацию. ' + error.message; }
  finally { buttons.forEach(b => b.disabled = false); }
});
const callback = new URLSearchParams(location.hash.slice(1));
if (callback.has('access_token')) {
  persist({access_token:callback.get('access_token'),refresh_token:callback.get('refresh_token'),
    expires_at:Math.floor(Date.now()/1000) + Number(callback.get('expires_in') || 0)});
  history.replaceState(null, '', location.pathname + location.search);
}
pick('#out').onclick = pick('#exit').onclick = logout;
pick('#again').onclick = check;
document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
showPanel(session ? 'Проверяем доступ…' : '');
check();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
