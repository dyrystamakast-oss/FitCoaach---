const fitCoachWebAuth = (() => {
  const form = document.getElementById("web-auth");
  const email = document.getElementById("web-auth-email");
  const submit = document.getElementById("web-auth-submit");
  const status = document.getElementById("web-auth-status");
  const roles = document.getElementById("fitcoach-role-actions");
  const back = document.getElementById("web-auth-back");
  const codeBox = document.getElementById("web-auth-code-box");
  const code = document.getElementById("web-auth-code");
  const verify = document.getElementById("web-auth-verify");
  let busy = false;

  function close() {
    form.hidden = true;
    roles.hidden = false;
    status.textContent = "";
    codeBox.hidden = true;
    code.value = "";
  }

  function open() {
    roles.hidden = true;
    form.hidden = false;
    email.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const address = email.value.trim();
    busy = true;
    submit.disabled = true;
    back.disabled = true;
    status.textContent = "";
    try {
      await fitCoachCloud.sendLink(address);
      codeBox.hidden = false;
      submit.textContent = "Отправить код ещё раз";
      status.textContent = "Мы отправили письмо. Введите код из письма ниже или откройте ссылку из письма в этом же браузере. Если письма нет, проверьте «Спам».";
      code.focus();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Попробуйте ещё раз.";
    } finally {
      busy = false;
      submit.disabled = false;
      back.disabled = false;
    }
  });

  back.addEventListener("click", close);

  async function checkCode() {
    if (busy) return;
    const token = code.value.replace(/\s+/g, "");
    if (!/^\d{6,8}$/.test(token)) {
      status.textContent = "Введите код из письма: только цифры.";
      return;
    }
    busy = true;
    verify.disabled = true;
    status.textContent = "Проверяем код…";
    try {
      await fitCoachCloud.verifyCode(email.value.trim(), token);
      await chooseRole("trainer", true);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Не удалось войти. Попробуйте ещё раз.";
    } finally {
      busy = false;
      verify.disabled = false;
    }
  }

  verify.addEventListener("click", checkCode);
  code.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      checkCode();
    }
  });

  async function finishLogin() {
    try {
      if (await fitCoachCloud.finishWebLogin()) await chooseRole("trainer", true);
    } catch (error) {
      open();
      status.textContent = error instanceof Error ? error.message : "Не удалось войти. Попробуйте снова.";
    }
  }

  async function signOut(button) {
    button.disabled = true;
    const status = document.getElementById("web-signout-status");
    status.textContent = "";
    try {
      if (!await fitCoachCloud.write(JSON.stringify(collectData()))) {
        status.textContent = "Сохранение ещё не подтверждено. Повторите попытку или скачайте копию перед закрытием вкладки.";
        return;
      }
      await fitCoachCloud.signOut();
      dbReady = false;
      window.location.reload();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Не удалось выйти.";
    } finally {
      button.disabled = false;
    }
  }

  return { open, signOut, finishLogin };
})();

// Load the trainer schedule enhancement without blocking the app bootstrap.
const fitCoachScheduleScript = document.createElement("script");
fitCoachScheduleScript.src = new URL("schedule-next.js", document.currentScript.src).href;
document.head.append(fitCoachScheduleScript);
