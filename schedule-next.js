(() => {
  "use strict";

  function mount() {
    const calendar = document.getElementById("cal-card");
    if (!calendar || typeof window.renderDay !== "function") return;

    const card = document.createElement("section");
    card.className = "card";
    card.setAttribute("aria-labelledby", "next-training-heading");
    card.innerHTML = '<h2 class="sec-title" id="next-training-heading" style="margin:0 0 8px">Следующая тренировка</h2>' +
      '<div class="row-name" style="overflow-wrap:anywhere"></div>' +
      '<div class="row-sub"></div>' +
      '<button type="button" class="big-btn big-green" style="margin:12px 0 0">Открыть занятие</button>';
    calendar.before(card);

    const name = card.querySelector(".row-name");
    const date = card.querySelector(".row-sub");
    const button = card.querySelector("button");
    let upcoming = null;

    function refresh() {
      const now = new Date();
      const today = todayKey();
      const clock = timeOf(now.getHours() * 60 + now.getMinutes());
      let earliest = "";
      let next = null;
      for (const entry of trainings) {
        if (entry.status !== "planned" || entry.sick || !entry.date || !entry.time) continue;
        if (entry.date < today || (entry.date === today && entry.time < clock)) continue;
        const key = entry.date + "T" + entry.time;
        if (next && key >= earliest) continue;
        const group = entry.groupId ? groupById(entry.groupId) : null;
        const client = findClientById(entry.clientId);
        if (!group && !client) continue;
        const groupKey = group ? [entry.groupId, entry.time, entry.date].join("|") : "";
        earliest = key;
        next = { entry, groupKey, label: group ? "Группа: " + group.name : client.name };
      }

      upcoming = next;
      name.textContent = next ? next.label : "";
      date.textContent = next ?
        (next.entry.date === today ? "Сегодня" : formatDate(next.entry.date)) + ", " + next.entry.time :
        "Нет запланированных занятий";
      button.hidden = !next;
      button.style.display = next ? "" : "none";
    }

    button.addEventListener("click", () => {
      refresh();
      if (!upcoming) return;
      const { entry, groupKey } = upcoming;
      selectedDate = entry.date;
      const [year, month] = entry.date.split("-").map(Number);
      viewYear = year;
      viewMonth = month - 1;
      openTrainingId = groupKey ? null : entry.id;
      openGSess = groupKey;
      rowTab = 0;
      smSelFood = null;
      gsOpenEx = -1;
      gsMsg = "";
      renderSchedule();

      const list = document.getElementById(viewMode === "week" ? "week-list" : "day-list");
      const action = groupKey ? "toggleGSess('" + groupKey + "')" : "toggleTraining(" + entry.id + ")";
      const row = Array.from(list.querySelectorAll(".row-btn[onclick]")).find(element =>
        element.getAttribute("onclick") === action
      );
      if (row) row.focus({ preventScroll: true });
      (row || list).scrollIntoView({ block: "start" });
    });

    const renderDayOriginal = window.renderDay;
    window.renderDay = function () {
      const result = renderDayOriginal.apply(this, arguments);
      refresh();
      return result;
    };

    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
    window.setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    refresh();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }
})();
