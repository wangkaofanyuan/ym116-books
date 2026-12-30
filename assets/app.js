(() => {
  // === Google Apps Script 收單設定 ===
  // 依 gas/部署教學.md 部署後，將結尾為 /exec 的網頁應用程式網址貼到下方 endpointUrl
  const GAS_CONFIG = {
    endpointUrl: "https://script.google.com/macros/s/AKfycbxbe7HSQ5PeX7VQOhTneZg9-jY_atObB6uJ_wmCE3MEIp3s7anw002kq-nXEapz4IQ/exec",
    submitToken: "",
  };

  const DATA = window.SCHOOL_BOOKS_DATA;
  if (!DATA) return;

  const STORAGE_KEY = "ym_116_exam_order_clean_v2";
  const itemsById = Object.fromEntries(DATA.items.map((it) => [it.id, it]));
  const seriesById = Object.fromEntries(DATA.series.map((s) => [s.id, s]));

  const state = {
    activeTab: "mock",
    subjectFilter: "全部",
    compOpen: { mock: true, yearly: false, topic: false },
    selectedIds: new Set(),
    student: { cls: "", seat: "", name: "" },
    lastSubmit: null,
    isSubmitting: false,
    wizard: {
      types: new Set(["mock", "yearly"]),
      subjects: new Set(["國文", "英文", "數學", "自然", "社會"]),
      splitMode: false,
      subSubjects: new Set(),
      level: "70–85",
      prefs: new Set(),
      overrides: { mock: null, yearly: null, topic: null },
    },
  };

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved) {
      if (Array.isArray(saved.selectedIds)) {
        saved.selectedIds.forEach((id) => {
          if (itemsById[id] && !itemsById[id].is_disabled) state.selectedIds.add(id);
        });
      }
      if (saved.student) state.student = { ...state.student, ...saved.student };
      if (saved.lastSubmit) state.lastSubmit = saved.lastSubmit;
    }
  } catch (_) {}

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          selectedIds: [...state.selectedIds],
          student: state.student,
          lastSubmit: state.lastSubmit,
        })
      );
    } catch (_) {}
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function fmtNTD(n) {
    return `NT$${Number(n || 0).toLocaleString("zh-TW")}`;
  }

  function getExamClock() {
    const examDate = new Date("2027-05-15T08:00:00+08:00");
    const now = new Date();
    const daysLeft = Math.max(0, Math.ceil((examDate - now) / (1000 * 60 * 60 * 24)));
    const m = now.getMonth() + 1;
    let phase = "二模實戰期（應用題彙編＋弱科補強）";
    let currentStageId = "st1";
    if (m === 1 || m === 2) {
      phase = "寒假弱科翻身期（主題式歷屆＋應用題彙編）";
      currentStageId = m === 1 && now.getDate() < 20 ? "st1" : "st2";
    } else if (m === 3) {
      phase = "全真歷屆演練期（年度式歷屆計時寫整回）";
      currentStageId = "st3";
    } else if (m === 4 || m === 5) {
      phase = "考前錯題收斂期（錯題二刷＋贈品重點速讀）";
      currentStageId = "st4";
    }
    const todayStr = `${now.getFullYear()}.${String(m).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;
    return { daysLeft, phase, currentStageId, todayStr };
  }

  // Pure CSS/Vector Book Cover Fallback
  function renderVectorBook(series, sizeClass = "") {
    return `
      <div class="vbook theme-${series.theme} ${sizeClass}" aria-hidden="true">
        <div class="vbook-pub">
          <span>${series.publisher}</span>
          <span class="vbook-year">116會考</span>
        </div>
        <div>
          <div class="vbook-code">${series.cover_code}</div>
          <div class="vbook-sub">${series.cover_sub}</div>
        </div>
        <div class="vbook-badge">${series.cover_badge}</div>
      </div>
    `;
  }

  // Local Post-Processed Cover Renderer (100% local assets/covers/*.webp, zero external requests)
  function renderBookCover(series, sizeClass = "") {
    if (!series.cover_file) return renderVectorBook(series, sizeClass);
    return `
      <div class="book-photo-wrap ${sizeClass}" data-sid="${series.id}" data-size="${sizeClass}">
        <img src="${series.cover_file}" alt="${series.display_name}" loading="lazy" class="local-cover-img" />
      </div>
    `;
  }

  function attachCoverFallbacks(container) {
    container.querySelectorAll(".local-cover-img").forEach((img) => {
      const swapToVector = () => {
        const wrap = img.parentElement;
        if (!wrap) return;
        const ser = seriesById[wrap.dataset.sid];
        if (ser) wrap.outerHTML = renderVectorBook(ser, wrap.dataset.size || "");
      };
      img.addEventListener("error", swapToVector);
      if (img.complete && img.naturalWidth === 0) swapToVector();
    });
  }

  function renderHero() {
    const clock = getExamClock();
    document.getElementById("heroDays").textContent = clock.daysLeft;
    document.getElementById("heroExamDate").textContent = DATA.meta.exam_date_display;
    document.getElementById("heroPhaseBadge").textContent = `目前階段：${clock.phase}`;
  }

  function renderGuideSections() {
    const g = DATA.guide;
    const clock = getExamClock();

    // 1. 選書三件事
    document.getElementById("prepNotesGrid").innerHTML = g.prep_notes
      .map(
        (n, idx) => `
      <div class="note-card">
        <span class="note-idx">重點 0${idx + 1}</span>
        <h3>${n.title}</h3>
        <p>${n.body}</p>
      </div>
    `
      )
      .join("");

    // 2. 四階段備考月曆
    document.getElementById("roadmapGrid").innerHTML = g.roadmap_4_stages
      .map((st) => {
        const isNow = st.id === clock.currentStageId;
        return `
        <div class="rm-card ${isNow ? "current" : ""}">
          <div class="rm-top">
            <span class="rm-period">${st.period}</span>
            <span class="rm-badge">${isNow ? "目前階段" : st.badge}</span>
          </div>
          <div class="rm-title">${st.title}</div>
          <div class="rm-focus">${st.focus}</div>
          <div class="rm-pair">建議搭配：${st.pairing}</div>
          <div class="rm-daily">${st.daily}</div>
        </div>
      `;
      })
      .join("");

    // 3. 三張書單總覽（純向量設計書卡）
    const shelvesEl = document.getElementById("overviewShelves");
    shelvesEl.innerHTML = DATA.tabs
      .map((t) => {
        const list = DATA.series.filter((s) => s.tab === t.id);
        return `
        <div class="shelf-block">
          <div class="shelf-head">
            <h3>${t.title}（${list.length} 系列）</h3>
            <span>${t.subtitle}</span>
          </div>
          <div class="shelf-row">
            ${list
              .map((s) => {
                const prices = s.items.filter((x) => !x.is_disabled).map((x) => x.group_price);
                const minP = Math.min(...prices);
                return `
                <button type="button" class="shelf-card" data-jump-tab="${t.id}">
                  ${renderBookCover(s)}
                  <strong>${s.display_name}</strong>
                  <small>${s.short_tag}</small>
                  <div class="shelf-price">團訂 ${fmtNTD(minP)} 起</div>
                </button>
              `;
              })
              .join("")}
          </div>
        </div>
      `;
      })
      .join("");
    attachCoverFallbacks(shelvesEl);

    shelvesEl.querySelectorAll(".shelf-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.jumpTab;
        state.subjectFilter = "全部";
        renderCatalog();
        document.getElementById("catalogSection").scrollIntoView({ behavior: "smooth" });
      });
    });

    // 4. 各科參考方向
    document.getElementById("levelTable").innerHTML = `
      <thead>
        <tr>
          <th>目前表現</th>
          <th>階段目標</th>
          <th>會考應用題彙編</th>
          <th>年度式歷屆試題</th>
          <th>主題式歷屆試題</th>
        </tr>
      </thead>
      <tbody>
        ${g.level_tiers
          .map(
            (r) => `
          <tr>
            <th>${r.band}</th>
            <td><span class="goal-pill">${r.goal}</span></td>
            <td>${r.mock}</td>
            <td>${r.yearly}</td>
            <td>${r.topic}</td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    `;
  }

  // Pricing & Special Rules Engine
  function computePricing() {
    const selected = [...state.selectedIds].map((id) => itemsById[id]).filter(Boolean);
    const bySeries = {};
    selected.forEach((it) => {
      if (!bySeries[it.series_id]) bySeries[it.series_id] = [];
      bySeries[it.series_id].push(it);
    });

    let totalList = 0;
    let totalGroup = 0;
    const gifts = [];
    const deals = [];
    const upsells = [];
    const dupWarnings = [];

    const h3800 = bySeries["hanlin_3800"] || [];
    const h3800Bundle = h3800.find((x) => x.is_bundle);
    const h3800FourSubjs = ["國文", "數學", "自然", "社會"];
    const h3800SelectedSingles = h3800.filter((x) => !x.is_bundle);
    const hanlin4DealActive =
      !h3800Bundle &&
      h3800FourSubjs.every((s) => h3800SelectedSingles.some((x) => x.subject_label === s));

    selected.forEach((it) => {
      totalList += it.list_price;
      totalGroup += it.group_price;
    });

    if (hanlin4DealActive) {
      const raw4Sum = h3800SelectedSingles
        .filter((x) => h3800FourSubjs.includes(x.subject_label))
        .reduce((a, b) => a + b.group_price, 0);
      const diff = raw4Sum - 943;
      if (diff > 0) totalGroup -= diff;
      deals.push({
        text: `已自動套用「翰林 3800 陽明 4 科特案」：國數自社合購實付 NT$943（再省 NT$${diff}），並視同套書全額附贈贈品！`,
      });
      gifts.push({
        series: "翰林 3800（4科特案視同套書）",
        gift: seriesById["hanlin_3800"].bundle_gift,
      });
    }

    Object.entries(bySeries).forEach(([sid, items]) => {
      const ser = seriesById[sid];
      const bundleItem = ser.items.find((x) => x.is_bundle);
      const hasBundle = items.some((x) => x.is_bundle);
      const singles = items.filter((x) => !x.is_bundle);

      if (hasBundle && ser.bundle_gift && ser.bundle_gift !== "無") {
        gifts.push({ series: ser.display_name, gift: ser.bundle_gift });
      }

      // Guardrail 1: same series has both bundle and singles (e.g. from stale storage)
      if (hasBundle && singles.length > 0) {
        dupWarnings.push({
          fixIds: singles.map((x) => x.id),
          fixLabel: "移除重複單科",
          text: `重複提醒：「${ser.display_name}」同時勾選了套書與單科（${singles.map((x) => x.subject_label).join("、")}），套書已包含該科！`,
        });
      }

      // Guardrail 2: same series has both combined subject (自然/社會) and split volumes (生物/理化/地科/理化地科/歷史/地理/公民)
      const sciCombined = singles.find((x) => x.subject_label === "自然");
      const sciSplits = singles.filter((x) => ["生物", "理化", "地科", "理化地科"].includes(x.subject_label));
      if (sciCombined && sciSplits.length > 0) {
        dupWarnings.push({
          fixIds: sciSplits.map((x) => x.id),
          fixLabel: "保留自然合冊",
          text: `重複提醒：「${ser.display_name}」同時勾選了「自然」合冊與分冊（${sciSplits.map((x) => x.subject_label).join("、")}），內容已重疊！`,
        });
      }
      const socCombined = singles.find((x) => x.subject_label === "社會");
      const socSplits = singles.filter((x) => ["歷史", "地理", "公民"].includes(x.subject_label));
      if (socCombined && socSplits.length > 0) {
        dupWarnings.push({
          fixIds: socSplits.map((x) => x.id),
          fixLabel: "保留社會合冊",
          text: `重複提醒：「${ser.display_name}」同時勾選了「社會」合冊與分冊（${socSplits.map((x) => x.subject_label).join("、")}），內容已重疊！`,
        });
      }

      if (bundleItem && !hasBundle && !(sid === "hanlin_3800" && hanlin4DealActive)) {
        const singleSum = singles.reduce((a, b) => a + b.group_price, 0);
        const diffToBundle = bundleItem.group_price - singleSum;
        if (singles.length >= 3 && diffToBundle <= 80) {
          const msg =
            diffToBundle <= 0
              ? `${ser.display_name} 單買 ${singles.length} 本要 ${fmtNTD(singleSum)}，直接換「${bundleItem.subject_label}」只要 ${fmtNTD(bundleItem.group_price)}（立省 ${fmtNTD(-diffToBundle)}${ser.bundle_gift !== "無" ? `＋送${ser.bundle_gift}` : ""}）！`
              : `${ser.display_name} 單買已達 ${fmtNTD(singleSum)}，只要加 ${fmtNTD(diffToBundle)} 就能換「${bundleItem.subject_label}」（${fmtNTD(bundleItem.group_price)}${ser.bundle_gift !== "無" ? `，多拿${ser.bundle_gift}` : ""}）！`;
          upsells.push({
            seriesId: sid,
            bundleId: bundleItem.id,
            singleIds: singles.map((x) => x.id),
            text: msg,
          });
        }
      }
    });

    // Guardrail 3: same form/tab selected multiple series covering overlapping subjects
    const formSeriesMap = {};
    Object.entries(bySeries).forEach(([sid, items]) => {
      const ser = seriesById[sid];
      if (!formSeriesMap[ser.tab]) formSeriesMap[ser.tab] = [];
      const covered = new Set();
      items.forEach((it) => {
        if (it.is_bundle) {
          ["國文", "英文", "數學", "自然", "社會"].forEach((s) => {
            if (!(sid === "hanlin_3800" && s === "英文")) covered.add(s);
          });
        } else {
          covered.add(it.main_subject);
        }
      });
      formSeriesMap[ser.tab].push({ ser, covered });
    });
    const tabNames = {
      mock: "會考應用題彙編",
      yearly: "年度式歷屆試題",
      topic: "主題式歷屆試題",
    };
    Object.entries(formSeriesMap).forEach(([tabKey, entries]) => {
      if (entries.length < 2) return;
      const subjCount = {};
      entries.forEach(({ covered }) => {
        covered.forEach((s) => {
          subjCount[s] = (subjCount[s] || 0) + 1;
        });
      });
      const overlaps = Object.keys(subjCount).filter((s) => subjCount[s] >= 2);
      if (overlaps.length > 0) {
        dupWarnings.push({
          fixIds: null,
          fixLabel: "",
          text: `同類重複選購提醒：您在「${tabNames[tabKey] || tabKey}」同時選了 ${entries.length} 個系列的「${overlaps.join("、")}」，請確認是否真的需要重複購買兩套。`,
        });
      }
    });

    return {
      selected,
      totalList,
      totalGroup,
      totalSavings: Math.max(0, totalList - totalGroup),
      hanlin4DealActive,
      gifts,
      deals,
      upsells,
      dupWarnings,
    };
  }

  function toggleItem(itemId) {
    const it = itemsById[itemId];
    if (!it || it.is_disabled) return;

    if (state.selectedIds.has(itemId)) {
      state.selectedIds.delete(itemId);
    } else {
      const ser = seriesById[it.series_id];
      const removedLabels = [];
      if (it.is_bundle) {
        ser.items.forEach((x) => {
          if (!x.is_bundle && state.selectedIds.has(x.id)) {
            state.selectedIds.delete(x.id);
            removedLabels.push(x.subject_label);
          }
        });
        state.selectedIds.add(itemId);
        if (removedLabels.length > 0) {
          showToast(`已改選「${it.subject_label}」，並自動移除同系列重複單科（${removedLabels.join("、")}）`);
        }
      } else {
        ser.items.forEach((x) => {
          if (x.is_bundle && state.selectedIds.has(x.id)) {
            state.selectedIds.delete(x.id);
            removedLabels.push(x.subject_label);
          }
        });
        state.selectedIds.add(itemId);
        if (removedLabels.length > 0) {
          showToast(`已改選單科「${it.subject_label}」，並自動取消同系列「${removedLabels.join("、")}」避免重複`);
        }
      }
    }
    saveState();
    renderAll();
  }

  // Recommendation Engine
  function computeRecommendations() {
    const { types, subjects, splitMode, subSubjects, level, prefs, overrides } = state.wizard;
    const recs = [];
    const wantVideo = prefs.has("video");
    const wantLiteracy = prefs.has("literacy");
    const wantShort = prefs.has("short_years");
    const wantBundle = prefs.has("bundle_value");

    const subjArr = [...subjects];
    const isYangming4 =
      subjArr.length === 4 &&
      ["國文", "數學", "自然", "社會"].every((s) => subjects.has(s));
    const isAll5 = subjArr.length === 5;
    const wantSubSplit = splitMode && subSubjects.size > 0;

    if (types.has("mock") && (subjArr.length > 0 || wantSubSplit)) {
      let sid = "kanghsuan_3800p";
      let reason = "16回加線上檢測與真人解題影音，套書贈送 30 回模擬題本。";

      if (wantSubSplit && [...subSubjects].some((s) => ["歷史", "地理", "公民", "理化地科"].includes(s))) {
        sid = "jinan_3900";
        reason = "四家中唯一開放單買歷史／地理／公民／理化地科分冊。";
      } else if (isYangming4) {
        sid = "hanlin_3800";
        reason = "符合陽明特案！選國數自社 4 科實付 NT$943 並比照套書附贈兩項贈品。";
      } else if (wantLiteracy && !wantVideo) {
        sid = "hanlin_3800";
        reason = "加碼 2 回素養新試界、國文每回附寫作，素養練習完整。";
      } else if (wantVideo) {
        sid = "kanghsuan_3800p";
        reason = "難題配真人影音與線上弱點分析，適合自主檢討錯題。";
      } else if (level === "85↑") {
        sid = "nani_3688";
        reason = "文揚題庫出題具鑑別度，低通過率難題附教師解題影片。";
      }

      if (overrides.mock && seriesById[overrides.mock]) {
        sid = overrides.mock;
        reason = seriesById[sid].tagline;
      }

      const ser = seriesById[sid];
      const pick = pickItemsFromSeries(ser, subjects, wantSubSplit ? subSubjects : null, isYangming4, isAll5, wantBundle);
      recs.push({ tabKey: "mock", tabLabel: "會考應用題彙編", series: ser, ...pick, reason });
    }

    if (types.has("yearly") && subjArr.length > 0) {
      let sid = "hanlin_past12";
      let reason = "完整收錄 104–115 共 12 屆，支援掃碼影音；套書附重點小冊與 15 回模擬。";

      if (wantShort) {
        sid = level === "60↓" ? "jinan_past6" : "kanghsuan_past5";
        reason =
          sid === "kanghsuan_past5"
            ? "111–115 近 5 屆全為 108 課綱真題，份量適中寫得完，套書 NT$330。"
            : "110–115 近 6 屆真題好消化，套書 NT$360 附 10 回模擬題本。";
      } else if (wantVideo) {
        sid = "hanlin_past12";
        reason = "12 屆真題附掃碼影音講解，套書加贈關鍵168小時與 15 回模擬。";
      } else if (wantBundle) {
        sid = "minglin_past10";
        reason = "近 10 屆已刪超範圍題，套書團訂 NT$360 附贈 20 回仿真模擬題本。";
      } else if (level === "85↑") {
        sid = "kanghsuan_past12";
        reason = "104–115 共 12 屆含補考且清楚標註超範圍題，適合計時衝刺。";
      }

      if (overrides.yearly && seriesById[overrides.yearly]) {
        sid = overrides.yearly;
        reason = seriesById[sid].tagline;
      }

      const ser = seriesById[sid];
      const pick = pickItemsFromSeries(ser, subjects, null, false, isAll5, wantBundle);
      recs.push({ tabKey: "yearly", tabLabel: "年度式歷屆試題", series: ser, ...pick, reason });
    }

    if (types.has("topic") && (subjArr.length > 0 || wantSubSplit)) {
      let sid = "minglin_dna";
      let reason = "依單元由易到難編排並附真人影音，支援合冊與分科單買。";

      if (wantSubSplit && [...subSubjects].every((s) => ["歷史", "地理", "公民"].includes(s))) {
        sid = "dingjia_topic";
        reason = "專為社會三科設計的獨立主題式分冊，單本團訂 NT$78。";
      } else if (wantSubSplit && [...subSubjects].some((s) => ["理化", "地科"].includes(s))) {
        sid = "nani_topic";
        reason = "自然拆成生物／理化／地科三本單賣，並附弱點補救專區。";
      } else if (wantVideo) {
        sid = "minglin_dna";
        reason = "主題式訂購單中主打真人解題影音，循序建立觀念。";
      } else if (isAll5 || wantBundle) {
        sid = "jinan_up";
        reason = "收錄近 15 年最完整，主題式唯一全科套書（NT$700）附 20 回模擬題本。";
      } else {
        sid = "nani_topic";
        reason = "近 10 年依主題整理並附補救專區，自然與社會六科皆可單買。";
      }

      if (overrides.topic && seriesById[overrides.topic]) {
        sid = overrides.topic;
        reason = seriesById[sid].tagline;
      }

      const ser = seriesById[sid];
      const pick = pickItemsFromSeries(ser, subjects, wantSubSplit ? subSubjects : null, false, isAll5, wantBundle);
      recs.push({ tabKey: "topic", tabLabel: "主題式歷屆試題", series: ser, ...pick, reason });
    }

    return recs;
  }

  function pickItemsFromSeries(ser, mainSubjects, subSubjects, isYangming4, isAll5, wantBundle) {
    const bundle = ser.items.find((x) => x.is_bundle);

    if (ser.id === "hanlin_3800" && isYangming4) {
      const picked = ser.items.filter((x) => ["國文", "數學", "自然", "社會"].includes(x.subject_label));
      return {
        items: picked,
        price: 943,
        label: "國文＋數學＋自然＋社會（4科特案視同套書）",
        giftNote: `附贈：${ser.bundle_gift}`,
      };
    }

    if (bundle && !subSubjects && (isAll5 || (mainSubjects.size >= 4 && wantBundle))) {
      return {
        items: [bundle],
        price: bundle.group_price,
        label: bundle.subject_label,
        giftNote: ser.bundle_gift && ser.bundle_gift !== "無" ? `附贈：${ser.bundle_gift}` : "",
      };
    }

    const picked = [];
    const fallbackNotes = [];
    const addUnique = (x) => {
      if (x && !x.is_disabled && !picked.includes(x)) picked.push(x);
    };

    if (subSubjects && subSubjects.size > 0) {
      const sciSubList = ["生物", "理化", "地科", "理化地科"];
      const socSubList = ["歷史", "地理", "公民"];
      const chosenSci = [...subSubjects].filter((s) => sciSubList.includes(s));
      const chosenSoc = [...subSubjects].filter((s) => socSubList.includes(s));

      // 1. Core subjects (國文/英文/數學) from mainSubjects
      ser.items.forEach((x) => {
        if (!x.is_bundle && !x.is_disabled && ["國文", "英文", "數學"].includes(x.main_subject) && mainSubjects.has(x.main_subject)) {
          addUnique(x);
        }
      });

      // 2. Science: match exact split volumes first; if unavailable in this series, fall back cleanly without silently dropping
      if (chosenSci.length > 0) {
        const missingSci = [];
        chosenSci.forEach((sub) => {
          const exact = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === sub);
          if (exact) {
            addUnique(exact);
          } else if ((sub === "理化" || sub === "地科") && ser.items.some((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "理化地科")) {
            addUnique(ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "理化地科"));
            fallbackNotes.push(`本系列無「${sub}」獨立冊，已改配「理化地科」`);
          } else {
            missingSci.push(sub);
          }
        });
        if (missingSci.length > 0) {
          const sciAll = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "自然");
          if (sciAll) {
            // Remove partial science splits in same series if falling back to combined 自然 to avoid overlap
            for (let i = picked.length - 1; i >= 0; i--) {
              if (sciSubList.includes(picked[i].subject_label)) picked.splice(i, 1);
            }
            addUnique(sciAll);
            fallbackNotes.push(`本系列無「${missingSci.join("、")}」單冊，改配「自然」合冊`);
          }
        }
      } else if (mainSubjects.has("自然")) {
        const sciAll = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "自然");
        if (sciAll) addUnique(sciAll);
        else {
          ser.items.forEach((x) => {
            if (!x.is_bundle && !x.is_disabled && x.main_subject === "自然") addUnique(x);
          });
        }
      }

      // 3. Social: match exact split volumes first; if unavailable, fall back cleanly to combined 社會
      if (chosenSoc.length > 0) {
        const missingSoc = [];
        chosenSoc.forEach((sub) => {
          const exact = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === sub);
          if (exact) addUnique(exact);
          else missingSoc.push(sub);
        });
        if (missingSoc.length > 0) {
          const socAll = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "社會");
          if (socAll) {
            for (let i = picked.length - 1; i >= 0; i--) {
              if (socSubList.includes(picked[i].subject_label)) picked.splice(i, 1);
            }
            addUnique(socAll);
            fallbackNotes.push(`本系列無「${missingSoc.join("、")}」單冊，改配「社會」合冊`);
          }
        }
      } else if (mainSubjects.has("社會")) {
        const socAll = ser.items.find((x) => !x.is_bundle && !x.is_disabled && x.subject_label === "社會");
        if (socAll) addUnique(socAll);
        else {
          ser.items.forEach((x) => {
            if (!x.is_bundle && !x.is_disabled && x.main_subject === "社會") addUnique(x);
          });
        }
      }
    } else {
      ser.items.forEach((x) => {
        if (x.is_bundle || x.is_disabled) return;
        if (mainSubjects.has(x.main_subject)) {
          if (ser.id === "minglin_dna" && ["生物", "理化地科", "歷史", "地理", "公民"].includes(x.subject_label)) return;
          if (ser.id === "jinan_3900" && x.subject_label === "理化地科") return;
          addUnique(x);
        }
      });
    }

    const sum = picked.reduce((a, b) => a + b.group_price, 0);
    if (bundle && picked.length >= 3 && bundle.group_price <= sum) {
      return {
        items: [bundle],
        price: bundle.group_price,
        label: `${bundle.subject_label}（比單買更省！）`,
        giftNote: ser.bundle_gift && ser.bundle_gift !== "無" ? `附贈：${ser.bundle_gift}` : "",
        fallbackNote: "",
      };
    }

    return {
      items: picked,
      price: sum,
      label: picked.map((x) => x.subject_label).join("、") || "請於下方完整勾選區細選",
      giftNote: "",
      fallbackNote: fallbackNotes.join("；"),
    };
  }

  function renderRecBoard() {
    const board = document.getElementById("recBoard");
    const clock = getExamClock();
    const recs = computeRecommendations();
    const { subjects, splitMode, subSubjects } = state.wizard;
    let subjsText = "";
    if (splitMode && subSubjects.size > 0) {
      const sciSubList = ["生物", "理化", "地科", "理化地科"];
      const socSubList = ["歷史", "地理", "公民"];
      const chosenSci = [...subSubjects].filter((s) => sciSubList.includes(s));
      const chosenSoc = [...subSubjects].filter((s) => socSubList.includes(s));
      const parts = ["國文", "英文", "數學"].filter((s) => subjects.has(s));
      if (chosenSci.length > 0) parts.push(`自然(${chosenSci.join("、")})`);
      else if (subjects.has("自然")) parts.push("自然");
      if (chosenSoc.length > 0) parts.push(`社會(${chosenSoc.join("、")})`);
      else if (subjects.has("社會")) parts.push("社會");
      subjsText = parts.join("・") || "尚未選科目";
    } else {
      subjsText = [...subjects].join("・") || "尚未選科目";
    }
    const estTotal = recs.reduce((a, b) => a + b.price, 0);
    const allRecIds = recs.flatMap((r) => r.items.map((x) => x.id));

    board.innerHTML = `
      <div class="rec-board-head">
        <div class="rec-board-title">專屬團購建議單</div>
        <div class="rec-board-meta">
          <div>${clock.todayStr}｜倒數 ${clock.daysLeft} 天</div>
          <div>陽明國中三年級</div>
        </div>
      </div>

      <div class="rec-summary-strip">
        科目：${subjsText}　｜　段考區間 ${state.wizard.level}
      </div>

      ${
        recs.length === 0
          ? `<p class="muted" style="padding:20px 0;text-align:center;">請先在左側勾選訂購單類型與科目，右側將即時整理推薦組合。</p>`
          : `
        <div class="rec-items">
          ${recs
            .map((r) => {
              const sameTabSeries = DATA.series.filter((s) => s.tab === r.tabKey);
              return `
              <div class="rec-row">
                <div class="rec-row-top">
                  <div>
                    <span class="rec-role-pill">${r.tabLabel}</span>
                    <div class="rec-row-name">${r.series.display_name}</div>
                    <div class="rec-row-sub"><strong>配置：</strong>${r.label}</div>
                    ${r.fallbackNote ? `<div class="rec-row-note">ℹ️ ${r.fallbackNote}</div>` : ""}
                    <div class="rec-row-sub">${r.reason}</div>
                  </div>
                  <div class="rec-row-price">
                    <strong>${fmtNTD(r.price)}</strong>
                  </div>
                </div>
                ${r.giftNote ? `<div class="rec-row-gift">🎁 ${r.giftNote}</div>` : ""}
                <div class="rec-row-actions">
                  <button type="button" class="btn-swap" data-swap-tab="${r.tabKey}" data-cur-sid="${r.series.id}">
                    換同類其他系列（共 ${sameTabSeries.length} 家）↻
                  </button>
                </div>
              </div>
            `;
            })
            .join("")}
        </div>

        <div class="rec-board-foot">
          <div class="rec-total-box">
            <span>建議組合預估（${allRecIds.length} 項）</span>
            <strong>${fmtNTD(estTotal)}</strong>
          </div>
          <button type="button" class="btn-primary" id="applyRecBtn">全部加入試算單 →</button>
        </div>
      `
      }
    `;

    board.querySelectorAll(".btn-swap").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tabKey = btn.dataset.swapTab;
        const curSid = btn.dataset.curSid;
        const pool = DATA.series.filter((s) => s.tab === tabKey).map((s) => s.id);
        const nextSid = pool[(pool.indexOf(curSid) + 1) % pool.length];
        state.wizard.overrides[tabKey] = nextSid;
        renderRecBoard();
      });
    });

    const applyBtn = document.getElementById("applyRecBtn");
    if (applyBtn) {
      applyBtn.addEventListener("click", () => {
        allRecIds.forEach((id) => {
          const it = itemsById[id];
          if (!it || it.is_disabled) return;
          const ser = seriesById[it.series_id];
          if (it.is_bundle) {
            ser.items.forEach((x) => {
              if (!x.is_bundle) state.selectedIds.delete(x.id);
            });
          } else {
            ser.items.forEach((x) => {
              if (x.is_bundle) state.selectedIds.delete(x.id);
            });
          }
          state.selectedIds.add(id);
        });
        saveState();
        renderAll();
        showToast(`已將 ${allRecIds.length} 項建議書目加入班級團購試算單！`);
        document.getElementById("cartCol").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }

  function renderTabs() {
    const wrap = document.getElementById("orderTabs");
    wrap.innerHTML = DATA.tabs
      .map(
        (t) => `
      <button type="button" class="tab-btn ${state.activeTab === t.id ? "active" : ""}" data-tab="${t.id}">
        <strong>${t.title}</strong>
        <span>${t.series_count} 系列・${t.subtitle}</span>
      </button>
    `
      )
      .join("");

    wrap.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.tab;
        state.subjectFilter = "全部";
        renderCatalog();
      });
    });

    const cur = DATA.tabs.find((t) => t.id === state.activeTab);
    document.getElementById("tabBanner").innerHTML =
      `對應紙本表單：<strong>${cur.form_name}</strong> — ${cur.subtitle}`;
  }

  function renderCompTable() {
    const box = document.getElementById("compBox");
    const open = state.compOpen[state.activeTab];

    let title = "";
    let tableHtml = "";

    if (state.activeTab === "mock") {
      const c = DATA.mock_comparison;
      title = `四大應用題彙編規格速查（翰林 3800 / 康軒 3800+ / 南一 3688 / 金安 3900）`;
      tableHtml = `
        <div class="comp-wrap">
          <table class="comp-table">
            <thead>
              <tr><th>項目</th>${c.columns.map((col) => `<th>${col}</th>`).join("")}</tr>
            </thead>
            <tbody>
              ${c.rows
                .map(
                  (r) =>
                    `<tr><th>${r.metric}</th>${c.columns.map((col) => `<td>${r[col]}</td>`).join("")}</tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.activeTab === "yearly") {
      const list = DATA.series.filter((s) => s.tab === "yearly");
      title = `6 大年度式歷屆試題規格速查（收錄年份・團訂套書價・贈品）`;
      tableHtml = `
        <div class="comp-wrap">
          <table class="comp-table">
            <thead>
              <tr><th>系列</th><th>收錄年份</th><th>套書團訂價</th><th>套書贈品</th><th>適合對象</th></tr>
            </thead>
            <tbody>
              ${list
                .map((s) => {
                  const b = s.items.find((x) => x.is_bundle);
                  return `<tr><th>${s.series_on_form}</th><td>${s.years}</td><td><strong>${fmtNTD(b ? b.group_price : 0)}</strong></td><td>${s.bundle_gift}</td><td>${s.best_for}</td></tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    } else {
      const list = DATA.series.filter((s) => s.tab === "topic");
      title = `4 大主題式歷屆試題規格速查（分冊彈性・影音・套書）`;
      tableHtml = `
        <div class="comp-wrap">
          <table class="comp-table">
            <thead>
              <tr><th>系列</th><th>收錄年份</th><th>自然／社會分冊</th><th>套書＆贈品</th><th>適合對象</th></tr>
            </thead>
            <tbody>
              ${list
                .map((s) => {
                  const b = s.items.find((x) => x.is_bundle);
                  const splits = s.items
                    .filter((x) => !x.is_bundle && ["自然", "社會"].includes(x.main_subject))
                    .map((x) => x.subject_label)
                    .join("、");
                  return `<tr><th>${s.series_on_form}</th><td>${s.years}</td><td>${splits}</td><td>${b ? `<strong>${fmtNTD(b.group_price)}</strong>（贈：${s.bundle_gift}）` : "僅單冊選購"}</td><td>${s.best_for}</td></tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    box.innerHTML = `
      <button type="button" class="comp-toggle" id="compToggleBtn">
        <span>${title}</span>
        <span>${open ? "收合 ▴" : "展開比較 ▾"}</span>
      </button>
      ${open ? `<div class="scroll-hint">← 左右滑動查看完整比較表 →</div>${tableHtml}` : ""}
    `;
    document.getElementById("compToggleBtn").addEventListener("click", () => {
      state.compOpen[state.activeTab] = !state.compOpen[state.activeTab];
      renderCompTable();
    });
  }

  function renderSubjectFilter() {
    const filters = ["全部", "全科套書", "國文", "英文", "數學", "自然", "社會"];
    const wrap = document.getElementById("subjectFilter");
    wrap.innerHTML = filters
      .map(
        (f) => `
      <button type="button" class="chip-xs ${state.subjectFilter === f ? "active" : ""}" data-f="${f}">${f}</button>
    `
      )
      .join("");
    wrap.querySelectorAll(".chip-xs").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.subjectFilter = btn.dataset.f;
        renderSubjectFilter();
        renderSeriesList();
      });
    });
  }

  function renderSeriesList() {
    const wrap = document.getElementById("seriesList");
    const list = DATA.series.filter((s) => s.tab === state.activeTab);

    wrap.innerHTML = list
      .map((s) => {
        const visibleItems =
          state.subjectFilter === "全部"
            ? s.items
            : s.items.filter((x) => x.main_subject === state.subjectFilter);

        if (visibleItems.length === 0) return "";
        const hasSelected = s.items.some((x) => state.selectedIds.has(x.id));

        return `
        <article class="series-card ${hasSelected ? "has-selected" : ""}">
          <div class="series-top">
            ${renderBookCover(s, "sm")}
            <div class="series-info">
              <div class="series-badges">
                <span class="pub-badge">${s.publisher}</span>
                <span class="tag-badge">${s.short_tag}</span>
              </div>
              <h3 class="series-title">${s.display_name}</h3>
              <p class="series-tagline">${s.tagline}</p>
              ${
                s.bundle_gift && s.bundle_gift !== "無"
                  ? `<div class="gift-pill">🎁 套書贈品：${s.bundle_gift}</div>`
                  : ""
              }
              ${s.special_rule_text ? `<div class="special-banner">★ ${s.special_rule_text}</div>` : ""}
            </div>
          </div>

          <div class="vol-grid">
            ${visibleItems
              .map((it) => {
                const isSel = state.selectedIds.has(it.id);
                const saveAmt = it.list_price - it.group_price;
                return `
                <button
                  type="button"
                  class="vol-btn ${it.is_bundle ? "bundle" : ""} ${isSel ? "selected" : ""}"
                  data-id="${it.id}"
                  ${it.is_disabled ? "disabled" : ""}
                  title="${it.is_disabled ? it.disabled_reason : `${it.series_name} ${it.subject_label}`}"
                >
                  <span class="vol-subj">${it.subject_label}${it.is_disabled ? "（不開團）" : ""}</span>
                  <span class="vol-prices">
                    <span class="vol-group">${fmtNTD(it.group_price)}</span>
                    <span class="vol-list">${fmtNTD(it.list_price)}</span>
                  </span>
                  <span class="vol-subnote">
                    ${
                      it.is_disabled
                        ? "學校拆為早自習考本"
                        : it.is_bundle
                        ? `套書省 ${saveAmt} 元`
                        : `省 ${saveAmt} 元`
                    }
                  </span>
                </button>
              `;
              })
              .join("")}
          </div>
        </article>
      `;
      })
      .join("");

    wrap.querySelectorAll(".vol-btn:not(:disabled)").forEach((btn) => {
      btn.addEventListener("click", () => toggleItem(btn.dataset.id));
    });
    attachCoverFallbacks(wrap);
  }

  function renderCart() {
    const p = computePricing();
    const count = p.selected.length;

    document.getElementById("cartSubtitle").textContent =
      count === 0 ? "尚未選擇書籍" : `已選 ${count} 項・依紙本訂購單分類`;

    const alertsEl = document.getElementById("smartAlerts");
    alertsEl.innerHTML =
      p.dupWarnings
        .map(
          (w, idx) => `
        <div class="alert-box warn">
          <span>⚠️ ${w.text}</span>
          ${w.fixIds ? `<button type="button" class="btn-warn" data-dupfix="${idx}">${w.fixLabel}</button>` : ""}
        </div>
      `
        )
        .join("") +
      p.deals.map((d) => `<div class="alert-box deal">🎉 ${d.text}</div>`).join("") +
      p.upsells
        .map(
          (u, idx) => `
        <div class="alert-box upsell">
          <span>💡 ${u.text}</span>
          <button type="button" class="btn-upsell" data-upsell="${idx}">一鍵換成套書</button>
        </div>
      `
        )
        .join("");

    alertsEl.querySelectorAll(".btn-warn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const w = p.dupWarnings[Number(btn.dataset.dupfix)];
        if (w && w.fixIds) {
          w.fixIds.forEach((id) => state.selectedIds.delete(id));
          saveState();
          renderAll();
          showToast("已自動移除重複項目！");
        }
      });
    });

    alertsEl.querySelectorAll(".btn-upsell").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = p.upsells[Number(btn.dataset.upsell)];
        u.singleIds.forEach((id) => state.selectedIds.delete(id));
        state.selectedIds.add(u.bundleId);
        saveState();
        renderAll();
        showToast("已切換為套書，贈品已自動列入！");
      });
    });

    const itemsEl = document.getElementById("cartItems");
    if (count === 0) {
      itemsEl.innerHTML = `<div class="cart-empty">可從上方「30 秒個人化推薦」一鍵帶入，或直接點選左側三張訂購單的各科書目。</div>`;
    } else {
      const formOrder = [
        "會考應用題彙編 班級訂購單",
        "116 年度式 歷屆試題 班級訂購單",
        "116 主題式 歷屆試題 班級訂購單",
      ];
      itemsEl.innerHTML = formOrder
        .map((fname) => {
          const group = p.selected.filter((x) => x.form_title === fname);
          if (group.length === 0) return "";
          return `
            <div class="cart-group">
              <div class="cart-group-title">${fname}</div>
              ${group
                .map(
                  (it) => `
                <div class="cart-row">
                  <div class="cart-row-name">
                    <strong>${it.series_on_form}｜${it.subject_label}</strong>
                    <small>定價 ${fmtNTD(it.list_price)}</small>
                  </div>
                  <div class="cart-row-right">
                    <strong>${fmtNTD(it.group_price)}</strong>
                    <button type="button" class="btn-remove" data-rm="${it.id}" aria-label="移除">×</button>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          `;
        })
        .join("");

      itemsEl.querySelectorAll(".btn-remove").forEach((btn) => {
        btn.addEventListener("click", () => toggleItem(btn.dataset.rm));
      });
    }

    const giftsEl = document.getElementById("cartGifts");
    if (p.gifts.length > 0) {
      giftsEl.classList.remove("hidden");
      giftsEl.innerHTML = `
        <strong>🎁 本次可獲套書贈品：</strong>
        <ul>${p.gifts.map((g) => `<li><strong>${g.series}</strong>：${g.gift}</li>`).join("")}</ul>
      `;
    } else {
      giftsEl.classList.add("hidden");
      giftsEl.innerHTML = "";
    }

    document.getElementById("sumListPrice").textContent = fmtNTD(p.totalList);
    document.getElementById("sumSavings").textContent = `-${fmtNTD(p.totalSavings)}`;
    document.getElementById("sumTotal").textContent = fmtNTD(p.totalGroup);

    document.getElementById("mobileTotal").textContent = fmtNTD(p.totalGroup);
    document.getElementById("mobileCount").textContent = `已選 ${count} 項・點此查看試算單 ▴`;

    // Render last submission receipt if any
    const recEl = document.getElementById("submitReceipt");
    if (state.lastSubmit) {
      recEl.classList.remove("hidden");
      recEl.innerHTML = `✅ 已送出至班級試算表（<strong>${state.lastSubmit.key}</strong>｜${state.lastSubmit.updatedAt}｜第 ${state.lastSubmit.version} 次送出｜${fmtNTD(state.lastSubmit.totalGroup)}）`;
    } else {
      recEl.classList.add("hidden");
    }
  }

  function openSubmitModal() {
    const p = computePricing();
    if (p.selected.length === 0) {
      showToast("請先勾選至少一本書再送出！");
      return;
    }
    const { cls, seat, name } = state.student;
    if (!cls || !seat || !name) {
      showToast("請先填寫完整的「班級、座號、姓名」！");
      document.getElementById("cartCol").scrollIntoView({ behavior: "smooth" });
      if (!cls) document.getElementById("studentClass").focus();
      else if (!seat) document.getElementById("studentSeat").focus();
      else document.getElementById("studentName").focus();
      return;
    }

    const body = document.getElementById("subModalBody");
    const hasEndpoint = Boolean(GAS_CONFIG.endpointUrl && GAS_CONFIG.endpointUrl.trim());
    const warnHtml = !hasEndpoint
      ? `<div class="submit-warn">
          <strong>⚙️ 尚未設定試算表收單網址（GAS Endpoint）</strong><br />
          請依 <code>gas/部署教學.md</code> 部署 Apps Script，並將 <code>/exec</code> 網址貼入 <code>assets/app.js</code> 第 5 行的 <code>endpointUrl</code> 即可啟用線上送單。
        </div>`
      : "";

    body.innerHTML = `
      ${warnHtml}
      <div class="submit-info-bar">
        陽明國中 3 年 ${cls} 班　${seat} 號　${name}
      </div>
      ${p.dupWarnings.map((w) => `<div class="alert-box warn" style="margin-bottom:8px;">⚠️ ${w.text}</div>`).join("")}
      <ul class="submit-list">
        ${p.selected
          .map(
            (it) =>
              `<li><strong>${it.series_on_form}｜${it.subject_label}</strong>（${it.form_title}）— ${fmtNTD(it.group_price)}</li>`
          )
          .join("")}
      </ul>
      ${p.deals.map((d) => `<div class="alert-box deal" style="margin-bottom:8px;">🎉 ${d.text}</div>`).join("")}
      ${
        p.gifts.length
          ? `<div class="cart-gifts"><strong>🎁 套書贈品：</strong><ul>${p.gifts
              .map((g) => `<li>${g.series}：${g.gift}</li>`)
              .join("")}</ul></div>`
          : ""
      }
      <div class="submit-pay-note">
        📅 收單截止日：<strong>2027/1/13（三）</strong>｜💰 <strong>送單時免先繳費，等書局開立個人收費單據後再繳費。</strong>
      </div>
      <div style="text-align:right;font-size:16px;font-weight:800;color:var(--navy-dark);">
        共 ${p.selected.length} 項｜應繳團訂總計：<span style="font-size:22px;">${fmtNTD(p.totalGroup)}</span>
      </div>
    `;

    const confirmBtn = document.getElementById("subConfirmBtn");
    confirmBtn.disabled = !hasEndpoint;
    confirmBtn.textContent = hasEndpoint ? "確認送出至試算表" : "尚未設定 GAS 網址";

    document.getElementById("submitModal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeSubmitModal() {
    if (state.isSubmitting) return;
    document.getElementById("submitModal").classList.add("hidden");
    document.body.style.overflow = "";
  }

  async function submitOrderToGas() {
    if (state.isSubmitting) return;
    const url = (GAS_CONFIG.endpointUrl || "").trim();
    if (!url) return;

    const p = computePricing();
    const { cls, seat, name } = state.student;
    const confirmBtn = document.getElementById("subConfirmBtn");
    state.isSubmitting = true;
    confirmBtn.disabled = true;
    confirmBtn.textContent = "送出中，請稍候…";

    const payload = {
      token: GAS_CONFIG.submitToken || "",
      cls,
      seat,
      name,
      totalList: p.totalList,
      totalSavings: p.totalSavings,
      totalGroup: p.totalGroup,
      deals: p.deals.map((d) => d.text),
      gifts: p.gifts,
      items: p.selected.map((it) => ({
        id: it.id,
        form_title: it.form_title,
        series_on_form: it.series_on_form,
        subject_label: it.subject_label,
        list_price: it.list_price,
        group_price: it.group_price,
      })),
    };

    try {
      // Use text/plain to avoid CORS preflight rejection on Google Apps Script Web App
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data || !data.ok) {
        throw new Error((data && data.error) || "試算表回應異常");
      }
      state.lastSubmit = {
        key: data.key,
        updatedAt: data.updatedAt,
        version: data.version,
        totalGroup: data.totalGroup,
      };
      saveState();
      state.isSubmitting = false;
      closeSubmitModal();
      renderCart();
      showToast(
        data.mode === "updated"
          ? `已更新 ${data.key} 的團購訂單（第 ${data.version} 次送出）！`
          : `訂單送出成功！已寫入試算表（${data.key}）`
      );
    } catch (err) {
      state.isSubmitting = false;
      confirmBtn.disabled = false;
      confirmBtn.textContent = "重新送出訂單";
      showToast(`送出失敗：${err.message || "請確認網路或 GAS 部署權限"}`);
    }
  }

  function renderFaqsAndReading() {
    document.getElementById("faqList").innerHTML = DATA.faqs
      .map(
        (f) => `
      <details class="faq-item">
        <summary>${f.q}</summary>
        <p>${f.a}</p>
      </details>
    `
      )
      .join("");

    const readingEl = document.getElementById("readingList");
    readingEl.innerHTML = DATA.related_reading
      .map(
        (r) => `
      <button type="button" class="reading-link" data-art-id="${r.id}">
        <div class="reading-meta">
          <strong>${r.title}</strong>
          <small>${r.badge}・${r.read_time}｜${r.subtitle}</small>
        </div>
        <span class="reading-arrow">站內閱讀 ›</span>
      </button>
    `
      )
      .join("");

    readingEl.querySelectorAll(".reading-link").forEach((btn) => {
      btn.addEventListener("click", () => openArticleModal(btn.dataset.artId));
    });
  }

  function openArticleModal(artId) {
    const art = (DATA.related_reading || []).find((r) => r.id === artId);
    if (!art) return;
    document.getElementById("artModalBadge").textContent = art.badge;
    document.getElementById("artModalReadTime").textContent = art.read_time;
    document.getElementById("artModalTitle").textContent = art.title;
    document.getElementById("artModalSub").textContent = art.subtitle;
    document.getElementById("artModalBody").innerHTML = art.html;
    document.getElementById("artModalBody").scrollTop = 0;

    const ctaBtn = document.getElementById("artCtaBtn");
    ctaBtn.textContent = art.cta_label || "回到選書";
    ctaBtn.onclick = () => {
      closeArticleModal();
      if (art.cta_tab) {
        state.activeTab = art.cta_tab;
        state.subjectFilter = "全部";
        renderCatalog();
      }
      const target = document.querySelector(art.cta_target || "#catalogSection");
      if (target) target.scrollIntoView({ behavior: "smooth" });
    };

    document.getElementById("articleModal").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeArticleModal() {
    document.getElementById("articleModal").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function renderCatalog() {
    renderTabs();
    renderCompTable();
    renderSubjectFilter();
    renderSeriesList();
  }

  function renderAll() {
    renderRecBoard();
    renderCatalog();
    renderCart();
  }

  function bindTocSpy() {
    const links = [...document.querySelectorAll("#tocNav .nav-pill")];
    const sections = links
      .map((a) => ({ a, el: document.querySelector(a.getAttribute("href")) }))
      .filter((x) => x.el);

    const onScroll = () => {
      const y = window.scrollY + 110;
      let current = sections[0];
      for (const s of sections) {
        if (s.el.offsetTop <= y) current = s;
      }
      links.forEach((l) => l.classList.remove("active"));
      if (current) current.a.classList.add("active");
    };
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  function bindEvents() {
    const resetOverrides = () => {
      state.wizard.overrides = { mock: null, yearly: null, topic: null };
    };

    document.querySelectorAll("#wizTypes .stage-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.val;
        if (state.wizard.types.has(v)) state.wizard.types.delete(v);
        else state.wizard.types.add(v);
        btn.classList.toggle("active");
        resetOverrides();
        renderRecBoard();
      });
    });

    const syncSubjUI = () => {
      document.querySelectorAll("#wizSubjects .chip-sm").forEach((btn) => {
        btn.classList.toggle("active", state.wizard.subjects.has(btn.dataset.val));
      });
      resetOverrides();
      renderRecBoard();
    };
    document.querySelectorAll("#wizSubjects .chip-sm").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.val;
        if (state.wizard.subjects.has(v)) state.wizard.subjects.delete(v);
        else state.wizard.subjects.add(v);
        syncSubjUI();
      });
    });
    document.getElementById("wizSelectAllSubj").addEventListener("click", () => {
      state.wizard.subjects = new Set(["國文", "英文", "數學", "自然", "社會"]);
      syncSubjUI();
    });
    document.getElementById("wizSelect4Subj").addEventListener("click", () => {
      state.wizard.subjects = new Set(["國文", "數學", "自然", "社會"]);
      syncSubjUI();
    });

    const splitToggle = document.getElementById("wizSplitToggle");
    const subWrap = document.getElementById("wizSubSubjects");
    splitToggle.addEventListener("change", () => {
      state.wizard.splitMode = splitToggle.checked;
      subWrap.classList.toggle("hidden", !splitToggle.checked);
      if (splitToggle.checked) {
        state.wizard.types.add("topic");
        document.querySelector('#wizTypes .stage-opt[data-val="topic"]').classList.add("active");
      }
      resetOverrides();
      renderRecBoard();
    });
    document.querySelectorAll("#wizSubSubjects .chip-xs").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.val;
        if (state.wizard.subSubjects.has(v)) state.wizard.subSubjects.delete(v);
        else state.wizard.subSubjects.add(v);
        btn.classList.toggle("active");
        resetOverrides();
        renderRecBoard();
      });
    });

    document.querySelectorAll("#wizLevel .chip-sm").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.wizard.level = btn.dataset.val;
        document.querySelectorAll("#wizLevel .chip-sm").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        resetOverrides();
        renderRecBoard();
      });
    });

    document.querySelectorAll("#wizPrefs .chip-sm").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.val;
        if (state.wizard.prefs.has(v)) state.wizard.prefs.delete(v);
        else state.wizard.prefs.add(v);
        btn.classList.toggle("active");
        resetOverrides();
        renderRecBoard();
      });
    });

    const clsIn = document.getElementById("studentClass");
    const seatIn = document.getElementById("studentSeat");
    const nameIn = document.getElementById("studentName");
    clsIn.value = state.student.cls;
    seatIn.value = state.student.seat;
    nameIn.value = state.student.name;
    [
      [clsIn, "cls"],
      [seatIn, "seat"],
      [nameIn, "name"],
    ].forEach(([el, key]) => {
      el.addEventListener("input", () => {
        state.student[key] = el.value.trim();
        saveState();
      });
    });

    document.getElementById("clearCartBtn").addEventListener("click", () => {
      if (state.selectedIds.size === 0) return;
      state.selectedIds.clear();
      saveState();
      renderAll();
      showToast("已清空試算單");
    });
    document.getElementById("submitOrderBtn").addEventListener("click", openSubmitModal);
    document.getElementById("mobileSubmitBtn").addEventListener("click", openSubmitModal);
    document.getElementById("mobileBarToggle").addEventListener("click", () => {
      document.getElementById("cartCol").scrollIntoView({ behavior: "smooth" });
    });

    document.getElementById("artBackdrop").addEventListener("click", closeArticleModal);
    document.getElementById("artCloseBtn").addEventListener("click", closeArticleModal);
    document.getElementById("artCloseFootBtn").addEventListener("click", closeArticleModal);
    document.getElementById("subBackdrop").addEventListener("click", closeSubmitModal);
    document.getElementById("subCloseBtn").addEventListener("click", closeSubmitModal);
    document.getElementById("subCancelBtn").addEventListener("click", closeSubmitModal);
    document.getElementById("subConfirmBtn").addEventListener("click", submitOrderToGas);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeArticleModal();
        closeSubmitModal();
      }
    });
  }

  renderHero();
  renderGuideSections();
  renderFaqsAndReading();
  bindEvents();
  bindTocSpy();
  renderAll();
})();
