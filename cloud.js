const fitCoachCloud = (() => {
  const { url, publishableKey } = window.FITCOACH_SUPABASE || {};
  const enabled = Boolean(url || publishableKey);
  const telegramLaunch = Boolean(window.Telegram?.WebApp?.initData);
  let client;
  let opening;
  let workspace;
  let revision;
  let lastSaved;
  let inFlight;
  let conflict = false;
  let retryAfter = 0;
  let access = null;
  let accessErr = "";

  function notice(message) {
    document.querySelectorAll("[data-fitcoach-cloud-status]").forEach((element) => {
      element.textContent = message;
      element.hidden = !message;
    });
  }

  function isPublicKey(key) {
    if (key?.startsWith("sb_publishable_")) return true;
    try {
      const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(atob(payload)).role === "anon";
    } catch {
      return false;
    }
  }

  function verifyConfiguration() {
    if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url || "") || !isPublicKey(publishableKey) || !window.supabase) {
      throw new Error("Не удалось загрузить настройки подключения FitCoach.");
    }
  }

  function browserClient() {
    if (telegramLaunch) throw new Error("Вход по почте доступен в обычном браузере.");
    verifyConfiguration();
    client ||= window.supabase.createClient(url, publishableKey, {
      auth: { storage: window.localStorage, storageKey: "fitcoach-web-auth", flowType: "pkce", detectSessionInUrl: false },
    });
    return client;
  }

  async function connectTelegram() {
    verifyConfiguration();
    const initData = window.Telegram.WebApp.initData;
    const bytes = new TextEncoder().encode(initData);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const storageKey = "fitcoach-auth-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    if (!client) {
      const storage = window.sessionStorage;
      for (const key of Object.keys(storage)) {
        if (key.startsWith("fitcoach-auth-") && key !== storageKey) storage.removeItem(key);
      }
      client = window.supabase.createClient(url, publishableKey, {
        auth: { storage, storageKey, detectSessionInUrl: false },
      });
    }
    const { data: restored } = await client.auth.getSession();
    if (!restored.session) {
      const response = await fetch(url + "/functions/v1/telegram-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: publishableKey },
        body: JSON.stringify({ initData }),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 401 || response.status === 409) {
        throw new Error("Закройте FitCoach и откройте его заново из Telegram.");
      }
      if (!response.ok) throw new Error("Вход временно недоступен. Если повтор не поможет, откройте FitCoach заново из Telegram.");
      const session = await client.auth.setSession(await response.json());
      if (session.error) throw new Error("Не удалось открыть сессию. Запустите FitCoach заново из Telegram.");
    }
  }

  async function connect() {
    if (telegramLaunch) {
      await connectTelegram();
    } else {
      const { data, error } = await browserClient().auth.getSession();
      if (error) throw new Error("Не удалось проверить вход. Попробуйте снова.");
      if (!data.session) return null;
    }
    const { data: user, error: userError } = await client.auth.getUser();
    if (userError || !user.user) throw new Error(telegramLaunch
      ? "Сессия недоступна. Запустите FitCoach заново из Telegram."
      : "Сессия недоступна. Войдите в аккаунт снова.");
    access = null;
    accessErr = "";
    try {
      const acc = await client.rpc("access_status");
      if (!acc.error && acc.data) access = acc.data;
      else accessErr = acc.error ? (acc.error.message || "ошибка") + (acc.error.code ? " (" + acc.error.code + ")" : "") : "пустой ответ";
    } catch (e) { access = null; accessErr = e && e.message ? e.message : "нет связи"; }
    if (access && !access.active) return { locked: true };
    const { data, error } = await client.from("fitcoach_workspace").select("snapshot, revision")
      .eq("owner_id", user.user.id).maybeSingle().abortSignal(AbortSignal.timeout(15_000));
    if (error) throw new Error("Не удалось загрузить данные тренера: " + (error.message || "ошибка") + (error.code ? " (" + error.code + ")" : ""));
    revision = data?.revision ?? 0;
    return { owner: user.user.id, snapshot: data?.snapshot };
  }

  async function open(initialize) {
    if (!workspace) {
      opening ||= (async () => {
        notice(telegramLaunch ? "Вход через Telegram…" : "Проверяем вход…");
        try {
          const data = await connect();
          if (!data) {
            notice("");
            return;
          }
          if (data.locked) {
            notice("");
            return;
          }
          lastSaved = initialize(data);
          workspace = data;
          notice(data.snapshot ? "Данные загружены из Supabase." : "Облачный кабинет пуст. Для переноса данных восстановите резервную копию в разделе «Данные».");
        } catch (error) {
          notice(error instanceof Error ? error.message : "Не удалось открыть кабинет тренера.");
        } finally {
          opening = undefined;
        }
      })();
      await opening;
    }
    return Boolean(workspace);
  }

  async function write(serialized) {
    if (!workspace || conflict || inFlight || Date.now() < retryAfter) return;
    if (serialized === lastSaved) return true;
    if (new TextEncoder().encode(serialized).length > 4_100_000) {
      notice("Данные слишком велики для облака. Скачайте резервную копию. Уменьшите количество фото перед повторным сохранением.");
      return;
    }
    inFlight = true;
    try {
      const { data, error } = await client.rpc("fitcoach_save_workspace", {
        p_revision: revision, p_snapshot: JSON.parse(serialized),
      }).abortSignal(AbortSignal.timeout(15_000));
      if (error) throw error;
      if (data === null) {
        conflict = true;
        notice("Данные в облаке изменились. Скачайте резервную копию текущих правок перед перезапуском.");
        return;
      }
      revision = data;
      lastSaved = serialized;
      notice("Изменения сохранены в Supabase.");
      return true;
    } catch {
      retryAfter = Date.now() + 10_000;
      notice("Облако не подтвердило сохранение. FitCoach повторит попытку. Перед закрытием скачайте резервную копию.");
    } finally {
      inFlight = false;
    }
  }

  async function accessRefresh() {
    if (!client) { accessErr = "нет входа в аккаунт"; return access; }
    const { data, error } = await client.rpc("access_status");
    if (!error && data) { access = data; accessErr = ""; }
    else accessErr = error ? (error.message || "ошибка") + (error.code ? " (" + error.code + ")" : "") : "пустой ответ";
    return access;
  }

  async function adminList() {
    if (!client) return null;
    const { data, error } = await client.rpc("access_admin_list");
    if (error) throw new Error("Не удалось загрузить список. Выполните access-setup.sql в Supabase.");
    return data;
  }

  async function adminRestore(owner, trial, paid, blocked) {
    if (!client) return false;
    const { data, error } = await client.rpc("access_admin_restore", { p_owner: owner, p_trial: trial || null, p_paid: paid || null, p_blocked: !!blocked });
    if (error) throw new Error("Не удалось отменить. Выполните access-admin-update.sql в Supabase.");
    return data === true;
  }

  async function adminSet(owner, action, days) {
    if (!client) return false;
    const { data, error } = await client.rpc("access_admin_set", { p_owner: owner, p_action: action, p_days: days || 0 });
    if (error) throw new Error("Не удалось изменить доступ.");
    return data === true;
  }

  async function sendLink(email) {
    const { error } = await browserClient().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    });
    if (error) throw new Error(error.status === 429
      ? "Достигнут лимит отправки писем. Попробуйте позже."
      : "Не удалось отправить письмо: " + (error.message || "ошибка") + (error.status ? " (" + error.status + ")" : ""));
  }


  let anon;
  function anonClient() {
    verifyConfiguration();
    anon ||= window.supabase.createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    return anon;
  }

  async function portalGet(token) {
    const { data, error } = await anonClient().rpc("portal_get", { p_token: token });
    if (error) throw new Error("Не удалось загрузить кабинет. Проверьте интернет.");
    return data || null;
  }

  async function portalSubmit(token, kind, text, photos) {
    const { data, error } = await anonClient().rpc("portal_submit", { p_token: token, p_kind: kind, p_text: text, p_photos: photos || {} });
    if (error) throw new Error("Не удалось отправить тренеру.");
    return data === true;
  }

  async function portalPublish(items) {
    if (!workspace || !client) throw new Error("Войдите в аккаунт.");
    const { data: user } = await client.auth.getUser();
    if (!user?.user) throw new Error("Сессия недоступна.");
    const stamp = new Date().toISOString();
    const rows = items.map((i) => ({ token: i.token, owner_id: user.user.id, client_id: i.clientId, cabinet: i.cabinet, updated_at: stamp }));
    const { error } = await client.from("fitcoach_portal").upsert(rows, { onConflict: "token" });
    if (error) throw new Error("Не удалось обновить кабинет клиента. Выполните portal-setup.sql в Supabase.");
  }

  async function portalInbox() {
    if (!workspace || !client) return [];
    const { data, error } = await client.from("fitcoach_portal").select("token,inbox").not("inbox_at", "is", null);
    if (error) return [];
    return data || [];
  }

  async function portalAck(token, count) {
    if (!workspace || !client) return false;
    const { data } = await client.rpc("portal_ack", { p_token: token, p_count: count });
    return data === true;
  }

  async function pushSave(subscription, leadMin, tzOffset, prefs) {
    if (!workspace || !client) throw new Error("Войдите в аккаунт, чтобы включить уведомления.");
    const { data: user } = await client.auth.getUser();
    if (!user?.user) throw new Error("Сессия недоступна. Войдите в аккаунт снова.");
    const { error } = await client.from("fitcoach_push").upsert({
      owner_id: user.user.id, endpoint: subscription.endpoint, subscription,
      lead_min: leadMin, tz_offset: tzOffset, enabled: true, prefs: prefs || {},
    }, { onConflict: "endpoint" });
    if (error) throw new Error("Не удалось сохранить подписку. Проверьте, что таблица fitcoach_push создана.");
  }

  async function pushRemove(endpoint) {
    if (!workspace || !client) return;
    await client.from("fitcoach_push").delete().eq("endpoint", endpoint);
  }

  async function pushTest() {
    if (!workspace || !client) throw new Error("Войдите в аккаунт.");
    const { data, error } = await client.functions.invoke("swift-handler", { body: { test: true } });
    if (error) return false;
    return Boolean(data?.ok);
  }

  async function verifyCode(email, token) {
    const { data, error } = await browserClient().auth.verifyOtp({ email, token, type: "email" });
    if (error || !data.session) throw new Error(error?.status === 429
      ? "Слишком много попыток. Подождите минуту."
      : "Неверный или просроченный код. Запросите новый.");
    return true;
  }

  async function finishWebLogin() {
    if (!enabled || telegramLaunch) return false;
    const callback = new URL(window.location.href);
    const fragment = new URLSearchParams(callback.hash.slice(1));
    const code = callback.searchParams.get("code");
    const errorCode = callback.searchParams.get("error_code") || fragment.get("error_code");
    if (!code && !errorCode) return false;
    for (const field of ["code", "error", "error_code", "error_description"]) callback.searchParams.delete(field);
    if (fragment.has("error_code")) callback.hash = "";
    window.history.replaceState(null, "", callback.pathname + callback.search + callback.hash);
    if (errorCode) throw new Error("Ссылка недействительна. Запросите новое письмо.");
    const { data, error } = await browserClient().auth.exchangeCodeForSession(code);
    if (error || !data.session) throw new Error("Запросите новую ссылку и откройте её в том же браузере.");
    return true;
  }

  async function signOut() {
    const { error } = await browserClient().auth.signOut({ scope: "local" });
    if (error) throw new Error("Не удалось выйти из аккаунта. Попробуйте снова.");
  }

  return { enabled, telegramLaunch, getAccess: () => access, getAccessError: () => accessErr, accessRefresh, adminList, adminSet, adminRestore, open, write, sendLink, verifyCode, pushSave, pushRemove, pushTest, portalGet, portalSubmit, portalPublish, portalInbox, portalAck, finishWebLogin, signOut };
})();
